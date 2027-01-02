import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { needId, UserError } from "./util";

const root = () => path.resolve(process.env.SOCIAL_DIR || "./data");
export const fileOf = (id: string, kind: "source" | "mp4" | "jpg") => path.join(root(), `${needId(id)}.${kind}`);
export const maxUpload = () => (Number(process.env.SOCIAL_MAX_FILE_MB) || 1024) * 1024 ** 2;

export async function saveUpload(id: string, body: ReadableStream<Uint8Array>): Promise<number> {
  await mkdir(root(), { recursive: true });
  const target = fileOf(id, "source");
  let seen = 0;
  const limit = new Transform({
    transform(chunk, _enc, done) {
      seen += chunk.length;
      if (seen > maxUpload()) done(new UserError(`The video is over ${Math.round(maxUpload() / 1024 ** 2)} MB`, 413));
      else done(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(body as import("node:stream/web").ReadableStream<Uint8Array>), limit, createWriteStream(`${target}.part`));
    await rename(`${target}.part`, target);
  } catch (e) {
    await rm(`${target}.part`, { force: true });
    throw e;
  }
  return seen;
}

export async function removeFiles(id: string, kinds: ("source" | "mp4" | "jpg")[] = ["source", "mp4", "jpg"]): Promise<void> {
  await Promise.all(kinds.map((k) => rm(fileOf(id, k), { force: true })));
}

function run(cmd: string, args: string[], seconds: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const out: Buffer[] = [];
    let err = "";
    const timer = setTimeout(() => p.kill("SIGKILL"), seconds * 1000);
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${path.basename(cmd)} stopped (${code}): ${err.trim().slice(-400)}`));
    });
  });
}

const SAFE = ["-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm,avi,mpegts"];
const ffmpeg = (args: string[], seconds = 120) => run(process.env.FFMPEG || "ffmpeg", ["-nostdin", "-v", "error", "-y", ...args], seconds);

export type Probe = { seconds: number; width: number; height: number; bytes: number; video: string; audio: string; pixels: string; fps: number };

export async function probe(file: string): Promise<Probe> {
  const out = JSON.parse((await run(process.env.FFPROBE || "ffprobe", ["-v", "error", ...SAFE, "-print_format", "json", "-show_format", "-show_streams", file], 120)).toString());
  const v = (out.streams ?? []).find((s: { codec_type: string; disposition?: { attached_pic?: number } }) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const a = (out.streams ?? []).find((s: { codec_type: string }) => s.codec_type === "audio");
  if (!v) throw new UserError("That file has no video in it");
  const [n, d] = String(v.avg_frame_rate || "0/1").split("/").map(Number);
  return {
    seconds: Number(out.format?.duration) || 0, width: v.width || 0, height: v.height || 0, bytes: (await stat(file)).size,
    video: v.codec_name || "", audio: a?.codec_name || "", pixels: v.pix_fmt || "", fps: d ? n / d : 0,
  };
}

export async function prepareVideo(id: string): Promise<Probe> {
  const src = fileOf(id, "source");
  const from = await probe(src);
  const out = fileOf(id, "mp4");
  const part = `${out}.part`;
  const ready = from.video === "h264" && from.audio === "aac" && from.pixels === "yuv420p" && Math.max(from.width, from.height) <= 1920 && from.fps <= 60.5;
  const silent = from.audio ? [] : ["-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100"];
  const encode = ready
    ? ["-c", "copy"]
    : ["-vf", "scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1", "-fpsmax", "60",
       "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-maxrate", "10M", "-bufsize", "20M", "-pix_fmt", "yuv420p", "-threads", "2",
       "-c:a", "aac", "-b:a", "160k", "-ar", "44100", "-ac", "2"];
  try {
    await ffmpeg([...SAFE, "-i", src, ...silent, "-map", "0:V:0", "-map", from.audio ? "0:a:0" : "1:a:0", ...(from.audio ? [] : ["-shortest"]), ...encode, "-map_metadata", "-1", "-movflags", "+faststart", "-f", "mp4", part], 3 * 3600);
    const made = await probe(part);
    if (made.video !== "h264" || made.seconds <= 0) throw new Error("the converted video is not usable");
    await ffmpeg([...SAFE, "-ss", String(Math.min(1, made.seconds / 2)), "-i", part, "-frames:v", "1", "-vf", "scale=480:-2", "-f", "image2", "-c:v", "mjpeg", "-update", "1", fileOf(id, "jpg")]);
    await rename(part, out);
    await removeFiles(id, ["source"]);
    return made;
  } catch (e) {
    await rm(part, { force: true });
    throw e;
  }
}

export async function stills(id: string, seconds: number): Promise<string[]> {
  const shots = await Promise.all([0.1, 0.4, 0.75].map((at) =>
    run(process.env.FFMPEG || "ffmpeg", ["-nostdin", "-v", "error", ...SAFE, "-ss", String(seconds * at), "-i", fileOf(id, "mp4"), "-frames:v", "1", "-vf", "scale=512:512:force_original_aspect_ratio=decrease", "-c:v", "mjpeg", "-f", "image2pipe", "-"], 60)));
  return shots.filter((b) => b.length).map((b) => b.toString("base64"));
}

export const thumb = (id: string) => readFile(fileOf(id, "jpg")).catch(() => null);

export async function videoResponse(req: Request, id: string): Promise<Response> {
  const file = fileOf(id, "mp4");
  const total = await stat(file).then((s) => s.size, () => 0);
  if (!total) return new Response("Not found", { status: 404 });
  const headers: Record<string, string> = { "content-type": "video/mp4", "accept-ranges": "bytes", "x-content-type-options": "nosniff", "cache-control": "private, max-age=300", "content-security-policy": "sandbox; default-src 'none'" };
  const asked = req.headers.get("range");
  const m = /^bytes=(\d*)-(\d*)$/.exec(asked ?? "");
  let start = 0;
  let end = total - 1;
  if (asked) {
    if (m?.[1]) {
      start = Number(m[1]);
      if (m[2]) end = Math.min(end, Number(m[2]));
    } else if (m?.[2]) start = Math.max(0, total - Number(m[2]));
    if (!m || (!m[1] && !m[2]) || start > end) return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${total}` } });
    headers["content-range"] = `bytes ${start}-${end}/${total}`;
  }
  headers["content-length"] = String(end - start + 1);
  const body = req.method === "HEAD" ? null : (Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream);
  return new Response(body, { status: asked ? 206 : 200, headers });
}
