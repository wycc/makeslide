/**
 * Blank audio.cpp settings are filled from what the machine has installed.
 *
 * The incident (2026-11-11, demo16): TTS fell back to audio.cpp with every field blank, and both
 * pages of a test deck failed with "尚未設定模型路徑" — although a Qwen3-TTS model and a built CLI
 * sat in the main checkout's `.audiocpp`. demo16 is a git worktree with no `.audiocpp` of its own,
 * the default CLI name is not on PATH, and both hosts had no voice.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  audioCppCheckoutCandidates,
  findBuiltAudioCppCli,
  inferAudioCppFamily,
  mainWorktreeRootOf,
  pickDefaultAudioCppModel,
  type InstalledAudioCppModel,
} from '../src/services/audiocppModels';
import {
  AUDIOCPP_QWEN3_DEFAULT_SPEAKER_VOICES,
  applyAudioCppMachineDefaults,
  withAudioCppDefaultSpeakerVoices,
  type AudioCppMachineDefaults,
} from '../src/services/audiocpp';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'audiocpp-defaults-'));

const qwen: InstalledAudioCppModel = {
  family: 'qwen3_tts', familyName: 'Qwen3-TTS', packageId: 'qwen3_tts_1_7b_customvoice_q8_0',
  label: 'Qwen3 CV', path: '/m/.audiocpp/models/Qwen3-TTS-12Hz-1.7B-CustomVoice-GGUF', precision: 'q8_0', isDefault: false,
};
const breeze: InstalledAudioCppModel = {
  family: 'breeze_tts', familyName: 'BreezeTTS 2', packageId: 'breeze_tts_2_q8_0',
  label: 'Breeze', path: '/m/.audiocpp/models/Breeze-TTS-2-GGUF/breeze-tts-2-q8_0.gguf', precision: 'q8_0', isDefault: true,
};

test('a linked git worktree resolves to its main worktree, and both .audiocpp dirs are candidates', () => {
  const main = tmp();
  const wt = tmp();
  fs.mkdirSync(path.join(main, '.git', 'worktrees', 'demo'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(main, '.git', 'worktrees', 'demo')}\n`);
  assert.equal(mainWorktreeRootOf(wt), main);
  assert.equal(mainWorktreeRootOf(main), null, 'the main worktree has a .git directory, not a file');
  assert.deepEqual(audioCppCheckoutCandidates('audiocpp_cli', wt), [path.join(wt, '.audiocpp'), path.join(main, '.audiocpp')]);
});

test('the built CLI for the backend wins, else the CPU release build; unfinished builds are skipped', () => {
  const co = tmp();
  const mk = (dir: string) => {
    fs.mkdirSync(path.join(co, 'build', dir, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(co, 'build', dir, 'bin', 'audiocpp_cli'), '');
  };
  fs.mkdirSync(path.join(co, 'build', 'linux-cuda-release'), { recursive: true }); // configured, never built
  mk('linux-cpu-debug');
  mk('linux-cpu-release');
  assert.equal(findBuiltAudioCppCli(co, 'cuda'), path.join(co, 'build', 'linux-cpu-release', 'bin', 'audiocpp_cli'));
  mk('linux-cuda-release');
  assert.equal(findBuiltAudioCppCli(co, 'cuda'), path.join(co, 'build', 'linux-cuda-release', 'bin', 'audiocpp_cli'));
  assert.equal(findBuiltAudioCppCli(tmp(), 'cpu'), null);
});

test('default model: catalog default, else Qwen3 CustomVoice, else the first; family inferred from a path', () => {
  assert.equal(pickDefaultAudioCppModel([qwen, breeze]), breeze);
  assert.equal(pickDefaultAudioCppModel([qwen]), qwen);
  assert.equal(pickDefaultAudioCppModel([]), null);
  assert.equal(inferAudioCppFamily(qwen.path, [qwen]), 'qwen3_tts');
  assert.equal(inferAudioCppFamily('/elsewhere/Qwen3-TTS-0.6B-Base', []), 'qwen3_tts');
  assert.equal(inferAudioCppFamily('/x/unknown.gguf', []), '');
});

const machine: AudioCppMachineDefaults = {
  binPath: '/m/.audiocpp/build/linux-cpu-release/bin/audiocpp_cli',
  installed: [qwen],
  model: qwen,
};

test('blank CLI settings take the installed CLI, model and family; a CPU-only build pins auto to cpu', () => {
  const out = applyAudioCppMachineDefaults(
    { mode: 'cli', binPath: 'audiocpp_cli', model: '', family: '', backend: 'auto' },
    machine,
    () => false,
  );
  assert.deepEqual(out, { binPath: machine.binPath, model: qwen.path, family: 'qwen3_tts', backend: 'cpu' });
});

test('explicit values always win, and a CLI found on PATH is kept', () => {
  const explicit = applyAudioCppMachineDefaults(
    { mode: 'cli', binPath: '/opt/audiocpp_cli', model: '/my/model.gguf', family: 'breeze_tts', backend: 'auto' },
    machine,
    () => false,
  );
  assert.deepEqual(explicit, { binPath: '/opt/audiocpp_cli', model: '/my/model.gguf', family: 'breeze_tts', backend: 'auto' });
  const onPath = applyAudioCppMachineDefaults(
    { mode: 'cli', binPath: 'audiocpp_cli', model: '', family: '', backend: 'cuda' },
    machine,
    () => true,
  );
  assert.equal(onPath.binPath, 'audiocpp_cli');
  assert.equal(onPath.backend, 'cuda');
});

test('server mode is left alone: its model ids belong to the server', () => {
  const out = applyAudioCppMachineDefaults(
    { mode: 'server', binPath: 'audiocpp_cli', model: '', family: '', backend: 'auto' },
    machine,
    () => false,
  );
  assert.equal(out.model, '');
  assert.equal(out.binPath, 'audiocpp_cli');
});

test('Qwen3 gets a male and a female default host, never the same speaker twice', () => {
  const { speaker1Voice: d1, speaker2Voice: d2 } = AUDIOCPP_QWEN3_DEFAULT_SPEAKER_VOICES;
  assert.deepEqual(withAudioCppDefaultSpeakerVoices('qwen3_tts', { speaker1Voice: '', speaker2Voice: '' }), { speaker1Voice: d1, speaker2Voice: d2 });
  assert.deepEqual(withAudioCppDefaultSpeakerVoices('qwen3_tts', { speaker1Voice: 'ryan', speaker2Voice: '' }), { speaker1Voice: 'ryan', speaker2Voice: d2 });
  assert.deepEqual(withAudioCppDefaultSpeakerVoices('qwen3_tts', { speaker1Voice: d2, speaker2Voice: '' }), { speaker1Voice: d2, speaker2Voice: d1 });
  assert.deepEqual(withAudioCppDefaultSpeakerVoices('breeze_tts', { speaker1Voice: '', speaker2Voice: '' }), { speaker1Voice: '', speaker2Voice: '' });
});
