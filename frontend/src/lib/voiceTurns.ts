export class VoiceTurns {
  private source = "";
  private session = "";
  private consumed = 0;
  private finalized = "";
  private interim = "";
  observe(source: string, speech: { session: string; text: string; interim?: string }) {
    if (source !== this.source || speech.session !== this.session || !speech.text.startsWith(this.finalized)) {
      this.source = source; this.session = speech.session; this.consumed = 0;
    }
    this.finalized = speech.text; this.interim = speech.interim ?? "";
    return this.prompt;
  }
  get prompt() { return [this.finalized.slice(this.consumed).trim(), this.interim.trim()].filter(Boolean).join(" "); }
  get ready() { return !!this.finalized.slice(this.consumed).trim() && !this.interim.trim(); }
  consume() { const text = this.finalized.slice(this.consumed).trim(); this.consumed = this.finalized.length; return text; }
  baseline(source: string, speech: { session: string; text: string; interim?: string }) { this.observe(source, speech); this.consumed = speech.text.length; }
}
