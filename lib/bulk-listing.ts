export type ListingStage =
  "checking" | "approval" | "listing" | "listed" | "skipped" | "failed";
export type ListingProgress = { stage: ListingStage; message: string };

export async function listSelected(
  ids: bigint[],
  price: bigint,
  operations: {
    active: () => boolean;
    prepare: (id: bigint) => Promise<"ready" | "listed" | "moved">;
    approve: (id: bigint) => Promise<void>;
    list: (id: bigint, price: bigint) => Promise<void>;
    report: (id: bigint, progress: ListingProgress) => void;
  },
) {
  const { report, prepare, approve, list, active } = operations;
  for (const id of new Set(ids)) {
    if (!active()) break;
    try {
      report(id, {
        stage: "checking",
        message: "Checking current ownership and listing",
      });
      const state = await prepare(id);
      if (state !== "ready") {
        report(
          id,
          state === "listed"
            ? { stage: "listed", message: "Already listed on chain" }
            : { stage: "skipped", message: "Edition has left this wallet" },
        );
        continue;
      }
      if (!active()) break;
      report(id, {
        stage: "approval",
        message: "Checking approval · confirm in MetaMask if prompted",
      });
      await approve(id);
      if (!active()) break;
      report(id, { stage: "listing", message: "Confirm listing in MetaMask" });
      await list(id, price);
      report(id, { stage: "listed", message: "Listing confirmed" });
    } catch (error) {
      report(id, {
        stage: "failed",
        message: error instanceof Error ? error.message : "Listing failed",
      });
    }
  }
}
