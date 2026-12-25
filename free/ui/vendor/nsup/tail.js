/* Mogg: «хвосты» слов после шумоподавления RNNoise.
   Нейросеть иногда глушит тихие окончания слов. Пока человек говорит (и ещё ~350 мс после),
   там, где очищенный звук резко затих, подмешиваем исходный голос (задержанный на столько же, сколько думает нейросеть).
   Во время громкой речи исходный звук не добавляется — так нет «эха», а в паузах шум по-прежнему убран полностью.
   Вход 0 — очищенный звук, вход 1 — исходный (уже задержанный). Выход — один канал. */
class MoggTail extends AudioWorkletProcessor {
  constructor() {
    super();
    this.env = 0;      // огибающая очищенного звука
    this.hold = 0;     // сколько ещё сэмплов «идёт речь»
    this.g = 0;        // текущая доля исходного звука
    this.atk = 1 - Math.exp(-1 / (0.002 * sampleRate));
    this.rel = 1 - Math.exp(-1 / (0.06 * sampleRate));
    this.smooth = 1 - Math.exp(-1 / (0.012 * sampleRate));
    this.holdLen = Math.round(0.35 * sampleRate);
  }

  process(inputs, outputs) {
    const wet = inputs[0] && inputs[0][0], dry = inputs[1] && inputs[1][0], out = outputs[0][0];
    if (!out) return true;
    if (!wet) { out.fill(0); return true; }
    const ON = 0.018, FULL = 0.09, MAXG = 0.6;
    for (let i = 0; i < out.length; i++) {
      const w = wet[i], a = Math.abs(w);
      this.env += (a > this.env ? this.atk : this.rel) * (a - this.env);
      if (this.env > ON) this.hold = this.holdLen;
      else if (this.hold > 0) this.hold--;
      // в «хвосте» речи: чем тише очищенный звук, тем больше исходного
      const target = this.hold > 0 ? Math.max(0, Math.min(MAXG, MAXG * (1 - this.env / FULL))) : 0;
      this.g += this.smooth * (target - this.g);
      out[i] = w + (dry ? dry[i] * this.g : 0);
    }
    return true;
  }
}
registerProcessor('mogg-tail', MoggTail);
