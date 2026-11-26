// Local-only MetaMask deployment console. Private signing material stays in the extension.
const http = require("node:http");
const { artifacts, ethers, network } = require("hardhat");

async function main() {
  if (network.name !== "bscTestnet") throw Error("Select --network bscTestnet");
  const admin = ethers.getAddress(process.env.ADMIN_WALLET_ADDRESS || "");
  const maxEditions = Number(process.env.MAX_EDITIONS || 10);
  if (!Number.isInteger(maxEditions) || maxEditions < 1 || maxEditions > 50)
    throw Error("MAX_EDITIONS must be 1–50");
  const names = ["MusicNFT", "MusicMarketplace", "MusicTrade"];
  const codes = await Promise.all(
    names.map(async (name) => (await artifacts.readArtifact(name)).bytecode),
  );
  const config = JSON.stringify({ admin, maxEditions, names, codes });
  const page = `<!doctype html><html lang="en"><meta charset="utf-8"><title>MusicChain deployment</title>
    <style>body{background:#101513;color:#eef5ee;font:17px system-ui;max-width:52rem;margin:8vh auto;padding:1rem}button{padding:.8rem}pre{white-space:pre-wrap;overflow-wrap:anywhere}a{color:#8bdd97}</style>
    <h1>Deploy MusicChain</h1><p>Connect the configured admin in MetaMask. Confirm three deployments on BSC Testnet. Keep this tab open through all confirmations.</p>
    <p id="identity"></p><button id="deploy">Connect &amp; deploy</button><pre id="output"></pre><p id="error" role="alert"></p>
    <script>const cfg=${config};
    const state=[];const ids=['NFT_CONTRACT_ADDRESS','MARKETPLACE_CONTRACT_ADDRESS','TRADE_CONTRACT_ADDRESS'];
    const out=document.getElementById('output'),error=document.getElementById('error'),button=document.getElementById('deploy');
    document.getElementById('identity').textContent='Admin '+cfg.admin+' · Edition cap '+cfg.maxEditions;
    const request=(method,params=[])=>window.ethereum.request({method,params});
    button.onclick=async()=>{button.disabled=true;error.textContent='';
      try {
        if (!window.ethereum) throw Error('Open this page in a browser with MetaMask.');
        await request('eth_requestAccounts');
        try{await request('wallet_switchEthereumChain',[{chainId:'0x61'}]);}catch(e){
          if(e.code!==4902)throw e;
          await request('wallet_addEthereumChain',[{chainId:'0x61',chainName:'BSC Testnet',nativeCurrency:{name:'Test BNB',symbol:'tBNB',decimals:18},rpcUrls:['https://bsc-testnet-dataseed.bnbchain.org'],blockExplorerUrls:['https://testnet.bscscan.com']}]);
        }
        for(let i=0;i<3;i++){
          if(state[i]?.address)continue;
          const [from]=await request('eth_accounts');
          if((from||'').toLowerCase()!==cfg.admin.toLowerCase() || await request('eth_chainId')!=='0x61')throw Error('Select the configured admin wallet on BSC Testnet.');
          const arg=(i===0?cfg.maxEditions.toString(16):state[0].address.slice(2)).padStart(64,'0');
          if(!state[i]?.hash){
            const hash=await request('eth_sendTransaction',[{from,chainId:'0x61',data:cfg.codes[i]+arg}]);
            state[i]={hash};out.textContent+=cfg.names[i]+' submitted: https://testnet.bscscan.com/tx/'+hash+'\\n';
          }
          let receipt;
          while(!receipt){
            if(await request('eth_chainId')!=='0x61')throw Error('Switch back to BSC Testnet and resume.');
            receipt=await request('eth_getTransactionReceipt',[state[i].hash]);
            if(!receipt)await new Promise(r=>setTimeout(r,2200));
          }
          if(receipt.status!=='0x1'||!receipt.contractAddress){state[i]=null;throw Error('Deployment reverted. Check the receipt before retrying.');}
          state[i].address=receipt.contractAddress;
          out.textContent+=ids[i]+'='+receipt.contractAddress+'\\n';
          if(i===0)out.textContent+='DEPLOYMENT_BLOCK='+BigInt(receipt.blockNumber).toString()+'\\n';
        }
        out.textContent+='Copy the addresses and deployment block to .env.local and restart Next.js.';
        button.textContent='Deployment confirmed';
      }catch(e){error.textContent=e.message;button.textContent='Resume deployment';button.disabled=false;}
    };</script></html>`;
  const server = http.createServer((req, res) => {
    const address = server.address();
    if (
      req.headers.host !== "127.0.0.1:" + address.port ||
      req.url !== "/" ||
      req.method !== "GET"
    ) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(page);
  });
  server.listen(0, "127.0.0.1", () =>
    console.log(
      "Open in your MetaMask browser: http://127.0.0.1:" +
        server.address().port +
        "\nStop with Control-C once the addresses are recorded.",
    ),
  );
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
