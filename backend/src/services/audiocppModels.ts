/**
 * Which audio.cpp TTS models are actually installed on this machine, for the settings menu.
 *
 * Typing a model path was the one part of setting up local TTS that had no right answer on the
 * page: it had to be absolute (the CLI is handed it verbatim), it was a directory for some families
 * and a file for others, and a wrong one only showed up as a failed synthesis. The machine already
 * knows the answer — audio.cpp's own catalog (`model_specs/<family>.json`) lists every package with
 * the files it installs, so a package is installed exactly when those files are there. That also
 * covers packages installed before model_manager started leaving a manifest behind.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config';
import { isQwen3TtsFamily } from './audiocpp';

export interface InstalledAudioCppModel {
  /** `--family` value, e.g. `breeze_tts`. */
  family: string;
  /** The family's own name, e.g. `BreezeTTS 2`. */
  familyName: string;
  /** Catalog package id, e.g. `breeze_tts_2_q8_0`. */
  packageId: string;
  /** Human name of the package, e.g. `BreezeTTS 2 Q8_0 GGUF`. */
  label: string;
  /** What goes in the model setting: absolute, and a directory or a file as the family needs. */
  path: string;
  precision: string;
  /** The catalog's recommended package for the family. */
  isDefault: boolean;
}

interface CatalogPackage {
  id?: unknown;
  display_name?: unknown;
  default?: unknown;
  precision?: unknown;
  target_directory?: unknown;
  files?: unknown;
}

/**
 * The audio.cpp checkout a configured CLI belongs to.
 *
 * The binary normally lives at `<checkout>/build/bin/audiocpp_cli` (or a build subdirectory);
 * a bare `audiocpp_cli` on PATH says nothing, so the checkout this app installs itself is the
 * fallback.
 */
export function audioCppCheckoutFor(binPath: string): string {
  const bin = binPath.trim();
  const match = /^(.*)[/\\]build[/\\](?:[^/\\]+[/\\])*bin[/\\]audiocpp_cli(?:\.exe)?$/.exec(bin);
  if (match?.[1] && path.isAbsolute(match[1])) return match[1];
  return path.join(config.repoRoot, '.audiocpp');
}

/**
 * The model value for a package.
 *
 * Qwen3-TTS is given its package *directory*: the backend switches between its CustomVoice,
 * VoiceDesign and Base packages by rewriting that directory name (audioCppModelPathForMode), and a
 * file name would not carry the marker in the same form. Everything else is given its single model
 * file when it has one — BreezeTTS 2 keeps q8_0 and bf16 side by side in one directory, so the
 * directory alone would not say which.
 */
export function audioCppModelValueFor(family: string, modelsRoot: string, pkg: { target: string; files: string[] }): string {
  if (isQwen3TtsFamily(family)) return path.join(modelsRoot, pkg.target);
  const ggufs = pkg.files.filter((f) => f.toLowerCase().endsWith('.gguf'));
  if (ggufs.length === 1) return path.join(modelsRoot, ggufs[0]!);
  return path.join(modelsRoot, pkg.target);
}

function readJson(file: string): Record<string, unknown> | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Every installed TTS package, grouped as the catalog lists them, one entry per distinct model value. */
export function listInstalledAudioCppModels(checkout: string): InstalledAudioCppModel[] {
  const specsDir = path.join(checkout, 'model_specs');
  const modelsRoot = path.join(checkout, 'models');
  let specFiles: string[];
  try {
    specFiles = fs.readdirSync(specsDir).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const out: InstalledAudioCppModel[] = [];
  const seen = new Set<string>();
  for (const file of specFiles) {
    const spec = readJson(path.join(specsDir, file));
    if (!spec || spec.category !== 'tts') continue;
    const family = typeof spec.family === 'string' ? spec.family : '';
    if (!family) continue;
    const familyName = typeof spec.display_name === 'string' ? spec.display_name : family;
    const packages = Array.isArray(spec.packages) ? (spec.packages as CatalogPackage[]) : [];
    for (const pkg of packages) {
      const id = typeof pkg.id === 'string' ? pkg.id : '';
      const target = typeof pkg.target_directory === 'string' ? pkg.target_directory : '';
      const files = Array.isArray(pkg.files) ? pkg.files.filter((f): f is string => typeof f === 'string') : [];
      if (!id || !target || files.length === 0) continue;
      // Installed means every file the catalog says the package brings is on disk. A directory
      // holding a *different* precision of the same model does not count as this package.
      if (!files.every((f) => fs.existsSync(path.join(modelsRoot, f)))) continue;
      const value = audioCppModelValueFor(family, modelsRoot, { target, files });
      if (seen.has(value)) continue;
      seen.add(value);
      out.push({
        family,
        familyName,
        packageId: id,
        label: typeof pkg.display_name === 'string' ? pkg.display_name : id,
        path: value,
        precision: typeof pkg.precision === 'string' ? pkg.precision : '',
        isDefault: pkg.default === true,
      });
    }
  }
  return out;
}

/**
 * The root of the main git worktree when `repoRoot` is a linked worktree (its `.git` is a file
 * reading `gitdir: <main>/.git/worktrees/<name>`), else null.
 *
 * audio.cpp is built and its models downloaded once, into the main checkout's `.audiocpp`
 * (several GB); a linked worktree such as the demo deployment has none of its own. Looking only
 * under the worktree made every default come up empty there — the CLI "not found", no model —
 * although everything was installed one directory over.
 */
export function mainWorktreeRootOf(repoRoot: string): string | null {
  let text: string;
  try {
    text = fs.readFileSync(path.join(repoRoot, '.git'), 'utf8');
  } catch {
    return null; // a directory (main worktree itself) or no git at all
  }
  const match = /^gitdir:\s*(.+?)\s*$/m.exec(text);
  if (!match?.[1]) return null;
  const gitdir = path.resolve(repoRoot, match[1]);
  const parts = gitdir.split(path.sep);
  const at = parts.lastIndexOf('worktrees');
  if (at < 1 || parts[at - 1] !== '.git') return null;
  return parts.slice(0, at - 1).join(path.sep) || path.sep;
}

/**
 * Where to look for an audio.cpp checkout, best first: the one the configured CLI belongs to (when
 * it is a full path into one), this checkout's `.audiocpp`, then the main worktree's.
 */
export function audioCppCheckoutCandidates(binPath: string, repoRoot: string = config.repoRoot): string[] {
  const out: string[] = [];
  const add = (dir: string | null) => { if (dir && !out.includes(dir)) out.push(dir); };
  const fromBin = audioCppCheckoutFor(binPath);
  if (fromBin !== path.join(config.repoRoot, '.audiocpp')) add(fromBin);
  add(path.join(repoRoot, '.audiocpp'));
  const main = mainWorktreeRootOf(repoRoot);
  if (main) add(path.join(main, '.audiocpp'));
  return out;
}

/** The first candidate checkout that has at least one TTS model installed, else the first candidate. */
export function resolveAudioCppCheckout(binPath: string, repoRoot: string = config.repoRoot): string {
  const candidates = audioCppCheckoutCandidates(binPath, repoRoot);
  return candidates.find((c) => listInstalledAudioCppModels(c).length > 0) ?? candidates[0]!;
}

/**
 * A built `audiocpp_cli` inside `checkout`, preferring the build for `backend`.
 *
 * The build script leaves one directory per backend (`build/linux-cuda-release`,
 * `build/linux-cpu-release`, …). A CUDA binary is what `--backend cuda` needs, so the match comes
 * first; a release build beats a debug one; CPU is the build that always runs.
 */
export function findBuiltAudioCppCli(checkout: string, backend: string): string | null {
  const exe = process.platform === 'win32' ? 'audiocpp_cli.exe' : 'audiocpp_cli';
  const buildRoot = path.join(checkout, 'build');
  let dirs: string[];
  try {
    dirs = fs.readdirSync(buildRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return null;
  }
  const rank = (name: string): number => {
    const n = name.toLowerCase();
    let score = 0;
    if (n.split(/[-_]/).includes(backend.toLowerCase())) score += 4;
    else if (n.split(/[-_]/).includes('cpu')) score += 2;
    if (n.includes('release')) score += 1;
    return score;
  };
  const found = [...dirs.sort((a, b) => rank(b) - rank(a) || a.localeCompare(b)).map((d) => path.join(buildRoot, d, 'bin', exe)), path.join(buildRoot, 'bin', exe)]
    .find((p) => fs.existsSync(p));
  return found ?? null;
}

/**
 * The model to use when none is configured: the catalog's recommended package if it is installed,
 * else Qwen3-TTS CustomVoice (the package with built-in speakers, so it works without a reference
 * clip or a 人設), else whatever is installed first.
 */
export function pickDefaultAudioCppModel(models: InstalledAudioCppModel[]): InstalledAudioCppModel | null {
  return (
    models.find((m) => m.isDefault) ??
    models.find((m) => isQwen3TtsFamily(m.family) && /customvoice/i.test(m.packageId)) ??
    models[0] ??
    null
  );
}

/**
 * The `--family` for a configured model value that came without one: the installed package it
 * points at, else a guess from the path. '' when neither says.
 */
export function inferAudioCppFamily(model: string, installed: InstalledAudioCppModel[]): string {
  const m = model.trim();
  if (!m) return '';
  const hit = installed.find((x) => path.resolve(x.path) === path.resolve(m));
  if (hit) return hit.family;
  if (/qwen3[-_]?tts/i.test(m)) return 'qwen3_tts';
  if (/breeze[-_]?tts/i.test(m)) return 'breeze_tts';
  return '';
}
