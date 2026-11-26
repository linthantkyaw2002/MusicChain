// MPEG Layer III frame boundaries let a preview omit all tags and partial frames.
const mpeg1 = [
  0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320,
];
const mpeg2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

export function mp3Preview(audio: Buffer) {
  let offset = 0;
  if (audio.toString("ascii", 0, 3) === "ID3") {
    const size = audio.subarray(6, 10);
    if (size.length !== 4 || size.some((n) => n > 127)) return;
    offset = 10 + size.reduce((sum, n) => sum * 128 + n, 0);
    if (audio[3] === 4 && audio[5] & 16) offset += 10;
  }
  const frames: { start: number; end: number; duration: number }[] = [];
  let streamFormat = "";
  while (offset + 4 <= audio.length) {
    const [sync, mode, rate, channels] = audio.subarray(offset, offset + 4);
    const version = (mode >> 3) & 3;
    const layer = (mode >> 1) & 3;
    const rateIndex = (rate >> 2) & 3;
    const bitrate = (version === 3 ? mpeg1 : mpeg2)[rate >> 4];
    if (
      sync !== 255 ||
      (mode & 224) !== 224 ||
      version === 1 ||
      layer !== 1 ||
      rateIndex === 3 ||
      !bitrate
    ) {
      if (
        audio.length - offset === 128 &&
        audio.toString("ascii", offset, offset + 3) === "TAG"
      )
        break;
      return;
    }
    const format = version + ":" + rateIndex;
    if (streamFormat && streamFormat !== format) return;
    streamFormat = format;
    const samples = version === 3 ? 1152 : 576;
    const hz =
      [44100, 48000, 32000][rateIndex] /
      (version === 3 ? 1 : version === 2 ? 2 : 4);
    const end =
      offset + Math.floor((samples * bitrate * 125) / hz) + ((rate >> 1) & 1);
    if (end > audio.length) return;
    // Info/Xing and VBRI frames advertise the full recording duration.
    const sideInfo =
      version === 3
        ? channels >> 6 === 3
          ? 17
          : 32
        : channels >> 6 === 3
          ? 9
          : 17;
    const tagAt = offset + 4 + (mode & 1 ? 0 : 2) + sideInfo;
    const info = audio.toString("ascii", tagAt, tagAt + 4);
    if (
      frames.length ||
      (info !== "Xing" &&
        info !== "Info" &&
        audio.toString("ascii", offset + 36, offset + 40) !== "VBRI")
    ) {
      frames.push({ start: offset, end, duration: samples / hz });
    }
    offset = end;
  }
  if (frames.length < 8) return;
  const count = Math.min(
    Math.floor(frames.length / 4),
    Math.floor(30 / frames[0].duration),
  );
  return audio.subarray(frames[0].start, frames[count - 1].end);
}
