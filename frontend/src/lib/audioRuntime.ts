export interface LiveAnalyser {
  analyser: AnalyserNode;
  sampleRate: number;
}

const analysers = new Map<string, LiveAnalyser>();

export function setAnalyser(id: string, analyser: AnalyserNode, sampleRate: number) {
  analysers.set(id, { analyser, sampleRate });
}

export function clearAnalyser(id: string, analyser?: AnalyserNode) {
  if (!analyser || analysers.get(id)?.analyser === analyser) analysers.delete(id);
}

export function getAnalyser(id: string): LiveAnalyser | null {
  return analysers.get(id) ?? null;
}
