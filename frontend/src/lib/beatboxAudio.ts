import { effectiveTrackGain, fitAudioChannels, nextLoopBoundary, toneToHz, type TrackMix } from "./beatbox";

export interface RecordedLoop {
  blob: Blob;
  mimeType: string;
  buffer: AudioBuffer;
}

export interface RecordOptions {
  duration: number | null;
  bpm: number;
  beatsPerBar: number;
  countInBeats: number;
  inputOffsetMs: number;
  click: boolean;
  sync?: boolean;
  onPhase?: (phase: "count-in" | "recording") => void;
}

export interface MixerTrack extends TrackMix {
  id: string;
}

export interface MixTrack extends MixerTrack {
  buffer: AudioBuffer;
  rate?: number;
}

interface TrackNodes {
  gain: GainNode;
  pan: StereoPannerNode;
  filter: BiquadFilterNode;
  analyser: AnalyserNode;
  send: GainNode;
  source: AudioBufferSourceNode | null;
}

const RECORD_MAX_SECONDS = 30;

function preferredMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
}

function makeImpulse(context: BaseAudioContext, seconds = 1.8): AudioBuffer {
  const length = Math.max(1, Math.floor(context.sampleRate * seconds));
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let index = 0; index < length; index++) {
      data[index] = (Math.random() * 2 - 1) * Math.pow(1 - index / length, 2.5);
    }
  }
  return buffer;
}

export class BeatBoxEngine {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private reverb: ConvolverNode | null = null;
  private nodes = new Map<string, TrackNodes>();
  private params = new Map<string, MixerTrack>();
  private trackBuffers = new Map<string, AudioBuffer>();
  private trackBaseRates = new Map<string, number>();
  private anySolo = false;
  private stream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micAnalyserNode: AnalyserNode | null = null;
  private micSink: GainNode | null = null;
  private recorder: MediaRecorder | null = null;
  private cancelPending: ((reason?: unknown) => void) | null = null;
  private phaseTimer: ReturnType<typeof setTimeout> | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private origin: number | null = null;
  private loopLength = 0;
  private masterLevel = 1;
  private masterFilter: BiquadFilterNode | null = null;
  private masterReverbWet: GainNode | null = null;
  private masterTone = 1;
  private masterReverb = 0.9;

  get activeContext() { return this.context; }
  get isRecording() { return Boolean(this.recorder && this.recorder.state !== "inactive"); }

  async ensure(): Promise<AudioContext> {
    if (!this.context) {
      const Constructor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Constructor) throw new Error("Web Audio is unavailable in this browser.");
      this.context = new Constructor();
      const master = this.context.createGain();
      master.gain.value = this.masterLevel;
      const masterFilter = this.context.createBiquadFilter();
      masterFilter.type = "lowpass";
      masterFilter.Q.value = 0.7;
      masterFilter.frequency.value = toneToHz(this.masterTone);
      this.masterFilter = masterFilter;
      master.connect(masterFilter).connect(this.context.destination);
      const reverb = this.context.createConvolver();
      reverb.buffer = makeImpulse(this.context);
      const wet = this.context.createGain();
      wet.gain.value = this.masterReverb;
      this.masterReverbWet = wet;
      reverb.connect(wet).connect(masterFilter);
      this.master = master;
      this.reverb = reverb;
      for (const [id, params] of this.params) this.apply(id, params);
    }
    if (this.context.state === "suspended") await this.context.resume();
    return this.context;
  }

  setMaster(value: number) {
    this.masterLevel = Math.max(0, Math.min(3, Number.isFinite(value) ? value : 1));
    if (!this.master) return;
    if (this.context) this.master.gain.setTargetAtTime(this.masterLevel, this.context.currentTime, 0.02);
    else this.master.gain.value = this.masterLevel;
  }

  setMasterTone(value: number) {
    this.masterTone = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 1));
    if (this.masterFilter) this.masterFilter.frequency.setTargetAtTime(toneToHz(this.masterTone), this.context?.currentTime ?? 0, 0.02);
  }

  setMasterReverb(value: number) {
    this.masterReverb = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 1));
    if (this.masterReverbWet) this.masterReverbWet.gain.setTargetAtTime(this.masterReverb, this.context?.currentTime ?? 0, 0.02);
  }

  setLoopLength(seconds: number) {
    this.loopLength = seconds;
  }

  nextSyncStart(minDelay = 0.05): number {
    const context = this.context;
    if (!context || this.loopLength <= 0) return 0;
    const earliest = context.currentTime + Math.max(0.05, minDelay);
    if (this.origin === null) this.origin = earliest;
    return nextLoopBoundary(earliest, this.origin, this.loopLength);
  }

  resetTransport() {
    this.origin = null;
  }

  setMixer(tracks: MixerTrack[], anySolo: boolean) {
    this.anySolo = anySolo;
    for (const track of tracks) {
      const previous = this.params.get(track.id);
      this.params.set(track.id, { ...previous, ...track });
      this.apply(track.id, track);
      this.restartSourceOnPitchChange(track.id, previous, track);
    }
  }

  private restartSourceOnPitchChange(id: string, previous: MixerTrack | undefined, next: MixerTrack) {
    const previousPitch = previous?.pitch ?? 1;
    if (next.pitch === previousPitch) return;
    const nodes = this.nodes.get(id);
    const context = this.context;
    const buffer = this.trackBuffers.get(id);
    if (!nodes || !context || !buffer || !nodes.source) return;
    const baseRate = (this.trackBaseRates.get(id) ?? 1) / previousPitch;
    const newRate = Math.max(0.01, baseRate * next.pitch);
    this.trackBaseRates.set(id, newRate);
    this.stop(id);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = newRate;
    source.connect(nodes.gain);
    source.onended = () => { if (nodes.source === source) nodes.source = null; };
    source.start(0);
    nodes.source = source;
  }

  private apply(id: string, params: TrackMix) {
    const nodes = this.nodes.get(id);
    const context = this.context;
    if (!nodes || !context) return;
    const now = context.currentTime;
    nodes.gain.gain.setTargetAtTime(effectiveTrackGain(params, this.anySolo), now, 0.02);
    nodes.pan.pan.setTargetAtTime(params.pan, now, 0.02);
    nodes.filter.frequency.setTargetAtTime(toneToHz(params.tone), now, 0.03);
    nodes.send.gain.setTargetAtTime(params.space * 0.8, now, 0.03);
  }

  private ensureTrack(id: string): TrackNodes {
    const existing = this.nodes.get(id);
    if (existing) return existing;
    const context = this.context;
    if (!context || !this.master || !this.reverb) throw new Error("Audio engine is not ready");
    const gain = context.createGain();
    const pan = context.createStereoPanner();
    const filter = context.createBiquadFilter();
    const analyser = context.createAnalyser();
    const send = context.createGain();
    filter.type = "lowpass";
    filter.frequency.value = 18000;
    filter.Q.value = 0.7;
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.78;
    gain.connect(pan).connect(filter);
    filter.connect(analyser);
    analyser.connect(this.master);
    filter.connect(send);
    send.connect(this.reverb);
    const nodes: TrackNodes = { gain, pan, filter, analyser, send, source: null };
    this.nodes.set(id, nodes);
    const params = this.params.get(id);
    if (params) this.apply(id, params);
    return nodes;
  }

  analyser(id: string): AnalyserNode | null {
    return this.nodes.get(id)?.analyser ?? null;
  }

  micAnalyser(): AnalyserNode | null {
    return this.micAnalyserNode;
  }

  start(id: string, buffer: AudioBuffer, when = 0, rate = 1) {
    const context = this.context;
    if (!context) return;
    this.stop(id);
    const nodes = this.ensureTrack(id);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = Math.max(0.01, Number.isFinite(rate) ? rate : 1);
    source.connect(nodes.gain);
    source.onended = () => { if (nodes.source === source) nodes.source = null; };
    const startAt = when > context.currentTime ? when : 0;
    source.start(startAt);
    nodes.source = source;
    this.trackBuffers.set(id, buffer);
    this.trackBaseRates.set(id, rate);
  }

  stop(id: string) {
    const nodes = this.nodes.get(id);
    if (!nodes?.source) return;
    try { nodes.source.stop(); } catch { /* already stopped */ }
    nodes.source.disconnect();
    nodes.source = null;
  }

  stopAll() {
    for (const id of this.nodes.keys()) this.stop(id);
  }

  trimTrailingSilence(buffer: AudioBuffer, threshold = 0.005): AudioBuffer {
    let start = 0;
    let end = buffer.length;
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const data = buffer.getChannelData(channel);
      let channelStart = 0;
      while (channelStart < data.length && Math.abs(data[channelStart]) < threshold) channelStart += 1;
      start = Math.max(start, channelStart);
      let channelEnd = data.length - 1;
      while (channelEnd >= channelStart && Math.abs(data[channelEnd]) < threshold) channelEnd -= 1;
      end = Math.min(end, channelEnd + 1);
    }
    if (start >= end || end <= 0 || start >= buffer.length) return buffer;

    const context = this.context;
    if (!context) return buffer;
    const fadeFrames = Math.max(1, Math.floor(0.05 * buffer.sampleRate));
    const newLength = Math.min(buffer.length, end - start + fadeFrames);
    const newBuffer = context.createBuffer(buffer.numberOfChannels, newLength, buffer.sampleRate);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const src = buffer.getChannelData(c);
      const dst = newBuffer.getChannelData(c);
      for (let i = 0; i < newLength; i++) {
        const srcIdx = start + i;
        let v = srcIdx < buffer.length ? src[srcIdx] : 0;
        if (i >= end - start) {
          v *= Math.max(0, (newLength - i) / fadeFrames);
        }
        dst[i] = v;
      }
    }
    return newBuffer;
  }

  padToLength(buffer: AudioBuffer, targetSeconds: number): AudioBuffer {
    const targetFrames = Math.max(1, Math.round(targetSeconds * buffer.sampleRate));
    if (buffer.length >= targetFrames) return buffer;
    const context = this.context;
    if (!context) return buffer;
    const newBuffer = context.createBuffer(buffer.numberOfChannels, targetFrames, buffer.sampleRate);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const src = buffer.getChannelData(c);
      const dst = newBuffer.getChannelData(c);
      // Repeat the trimmed content to fill the loop length so sync tracks
      // stay in phase without adding dead silence.
      let written = 0;
      while (written < targetFrames) {
        const copyLen = Math.min(targetFrames - written, buffer.length);
        dst.set(src.subarray(0, copyLen), written);
        written += copyLen;
      }
    }
    return newBuffer;
  }

  private clearTimers() {
    if (this.phaseTimer) { clearTimeout(this.phaseTimer); this.phaseTimer = null; }
    if (this.stopTimer) { clearTimeout(this.stopTimer); this.stopTimer = null; }
  }

  private click(at: number, accent: boolean) {
    const context = this.context;
    if (!context || !this.master) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "square";
    oscillator.frequency.value = accent ? 1320 : 880;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.12, at + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
    oscillator.connect(gain);
    gain.connect(this.master);
    oscillator.start(at);
    oscillator.stop(at + 0.06);
  }

  private async openMicrophone(): Promise<MediaStream> {
    if (this.stream?.getAudioTracks().some((track) => track.readyState === "live")) return this.stream;
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.micSource?.disconnect();
      this.micSink?.disconnect();
      this.stream = null;
      this.micSource = null;
      this.micAnalyserNode = null;
      this.micSink = null;
    }
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone access requires HTTPS or localhost and a supported browser.");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const context = await this.ensure();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.72;
    const sink = context.createGain();
    sink.gain.value = 0;
    source.connect(analyser);
    analyser.connect(sink).connect(context.destination);
    this.stream = stream;
    this.micSource = source;
    this.micAnalyserNode = analyser;
    this.micSink = sink;
    return stream;
  }

  async record(options: RecordOptions): Promise<RecordedLoop> {
    if (typeof MediaRecorder === "undefined") throw new Error("Recording is unavailable in this browser. Try Chrome or Edge.");
    const context = await this.ensure();
    const stream = await this.openMicrophone();
    const mimeType = preferredMimeType();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    this.recorder = recorder;
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const stopped = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" }));
      recorder.onerror = () => reject(new Error("Recording failed"));
    });
    const cancelled = new Promise<never>((_, reject) => {
      this.cancelPending = () => reject(new Error("Recording cancelled"));
    });
    const finish = () => { if (recorder.state !== "inactive") recorder.stop(); };
    const begin = () => {
      if (recorder.state === "inactive") recorder.start();
      options.onPhase?.("recording");
    };
    const beat = 60 / Math.max(1, options.bpm);
    const countInBeats = Math.max(0, options.countInBeats);
    const countIn = countInBeats * beat;
    const alignToGrid = Boolean(options.sync) || options.duration !== null;
    let leadMs = 0;
    if (alignToGrid) {
      const start = this.nextSyncStart(countIn + 0.1);
      if (options.click && countInBeats > 0) {
        const leadBeats = Math.max(1, Math.ceil((start - context.currentTime) / beat - 1e-6));
        for (let index = leadBeats; index >= 1; index--) {
          const at = start - index * beat;
          if (at > context.currentTime) this.click(at, index === 1 || index % Math.max(2, options.beatsPerBar) === 0);
        }
        this.click(start, true);
      }
      leadMs = Math.max(0, (start - context.currentTime) * 1000);
      if (leadMs > 0 || countInBeats > 0) options.onPhase?.("count-in");
      this.phaseTimer = setTimeout(begin, leadMs);
    } else {
      begin();
    }
    if (options.duration !== null) {
      this.stopTimer = setTimeout(finish, leadMs + options.duration * 1000);
    }
    let blob: Blob;
    try {
      blob = await Promise.race([stopped, cancelled]);
    } finally {
      this.clearTimers();
      this.recorder = null;
      this.cancelPending = null;
    }
    let decoded: AudioBuffer;
    try {
      decoded = await context.decodeAudioData(await blob.arrayBuffer());
    } catch {
      throw new Error("Could not decode the recording. Try Chrome or Edge.");
    }
    const fadeFrames = Math.round(decoded.sampleRate * 0.005);
    const targetLength = options.duration === null ? decoded.length : Math.round(options.duration * decoded.sampleRate);
    const offset = Math.round((options.inputOffsetMs / 1000) * decoded.sampleRate);
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, channel) => fitAudioChannels([decoded.getChannelData(channel)], targetLength, offset, fadeFrames)[0]);
    const buffer = context.createBuffer(channels.length, Math.max(1, Math.round(targetLength)), decoded.sampleRate);
    channels.forEach((channel, index) => buffer.copyToChannel(new Float32Array(channel), index));
    return { blob, mimeType: blob.type || mimeType || "audio/webm", buffer };
  }

  stopRecording() {
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
  }

  cancelCountIn() {
    if (!this.cancelPending) return;
    this.clearTimers();
    this.cancelPending();
  }

  async renderMix(tracks: MixTrack[], seconds: number, sampleRate = 44100): Promise<AudioBuffer> {
    const Constructor = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
    if (!Constructor) throw new Error("Offline audio rendering is unavailable in this browser.");
    const duration = Math.max(0.1, Math.min(RECORD_MAX_SECONDS * 4, seconds));
    const offline = new Constructor(2, Math.max(1, Math.ceil(duration * sampleRate)), sampleRate);
    const master = offline.createGain();
    master.gain.value = 1;
    const masterFilter = offline.createBiquadFilter();
    masterFilter.type = "lowpass";
    masterFilter.Q.value = 0.7;
    masterFilter.frequency.value = toneToHz(this.masterTone);
    master.connect(masterFilter).connect(offline.destination);
    const reverb = offline.createConvolver();
    reverb.buffer = makeImpulse(offline);
    const wet = offline.createGain();
    wet.gain.value = this.masterReverb;
    reverb.connect(wet).connect(masterFilter);
    const anySolo = tracks.some((track) => track.solo);
    for (const track of tracks) {
      const gain = offline.createGain();
      gain.gain.value = effectiveTrackGain(track, anySolo);
      const pan = offline.createStereoPanner();
      pan.pan.value = track.pan;
      const filter = offline.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = toneToHz(track.tone);
      filter.Q.value = 0.7;
      const send = offline.createGain();
      send.gain.value = track.space * 0.8;
      gain.connect(pan).connect(filter);
      filter.connect(master);
      filter.connect(send).connect(reverb);
      const source = offline.createBufferSource();
      source.buffer = track.buffer;
      source.loop = true;
      source.playbackRate.value = Math.max(0.01, track.rate ?? 1);
      source.connect(gain);
      source.start(0);
      if (track.buffer.duration > duration) source.stop(duration);
    }
    master.gain.setValueAtTime(1, Math.max(0, duration - 0.05));
    master.gain.linearRampToValueAtTime(0, duration);
    return offline.startRendering();
  }

  dispose() {
    this.stopRecording();
    this.clearTimers();
    this.stopAll();
    if (this.stream) this.stream.getTracks().forEach((track) => track.stop());
    try { this.micSource?.disconnect(); } catch { /* ignore */ }
    try { this.micSink?.disconnect(); } catch { /* ignore */ }
    this.stream = null;
    this.micSource = null;
    this.micAnalyserNode = null;
    this.micSink = null;
    this.recorder = null;
    for (const nodes of this.nodes.values()) {
      try { nodes.source?.disconnect(); } catch { /* ignore */ }
      nodes.gain.disconnect();
      nodes.pan.disconnect();
      nodes.filter.disconnect();
      nodes.analyser.disconnect();
      nodes.send.disconnect();
    }
    this.nodes.clear();
    this.params.clear();
    this.trackBuffers.clear();
    this.trackBaseRates.clear();
    try { this.masterFilter?.disconnect(); } catch { /* ignore */ }
    try { this.masterReverbWet?.disconnect(); } catch { /* ignore */ }
    this.masterFilter = null;
    this.masterReverbWet = null;
    if (this.context && this.context.state !== "closed") void this.context.close();
    this.context = null;
    this.master = null;
    this.reverb = null;
    this.origin = null;
  }
}
