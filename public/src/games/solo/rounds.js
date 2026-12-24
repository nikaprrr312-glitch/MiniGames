// Движок раундов для казино-автоматов (Crash, Wheel, Jackpot, Roulette).
// Фазы: betting → locking → playing → payout → idle → betting → ...
// Боты в betting фазе имитируют «живой стол» (их ставки виртуальные).

const DEFAULT_PHASES = {
  betting: 25000,
  locking: 5000,
  playing: 6000,
  payout: 2500,
  idle: 1500,
};

const BOT_NAMES = ["Alex", "Marina", "Timur", "Dmitry", "Kate", "Nikita", "Sofia", "Ivan", "Olga", "Pavel", "Anna", "Sergey"];
const BOT_AVATARS = ["🐺", "🦊", "🐱", "🐼", "🦁", "🐯", "🐸", "🐙", "🦄", "🐳"];
const BOT_AMOUNTS = [10, 25, 50, 100, 200, 500];

export class RoundEngine {
  constructor(opts = {}) {
    this.phases = { ...DEFAULT_PHASES, ...(opts.phases || {}) };
    this.botCount = opts.botCount ?? 4;
    this.phase = "idle";
    this.roundId = 0;
    this.phaseEndsAt = 0;
    this.timeLeft = 0;
    this.bets = [];
    this.lastResult = null;
    this.subscribers = new Set();
    this.running = false;
    this._timers = [];
    this._rafId = 0;
  }

  subscribe(cb) {
    this.subscribers.add(cb);
    return () => this.subscribers.delete(cb);
  }

  emit(event) {
    for (const cb of this.subscribers) {
      try { cb(event); } catch (e) { console.warn("[RoundEngine]", e); }
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.roundId = 0;
    this._nextPhase("idle");
  }

  stop() {
    this.running = false;
    this._timers.forEach(clearTimeout);
    this._timers = [];
    cancelAnimationFrame(this._rafId);
    this.emit({ type: "stop" });
  }

  placeBet(amount, pick = null) {
    if (this.phase !== "betting") return { ok: false, reason: "not_betting" };
    const bet = {
      playerId: "me",
      name: "Вы",
      avatar: "⭐",
      amount: Number(amount),
      pick,
      isBot: false,
    };
    this.bets.push(bet);
    this.emit({ type: "bet", bet });
    return { ok: true, bet };
  }

  finishGame(result) {
    if (this.phase !== "playing") return;
    this.lastResult = result;
    this._clearPhaseTimer();
    this.emit({ type: "result", result });
    this._nextPhase("payout");
  }

  get totalBank() {
    return this.bets.reduce((s, b) => s + b.amount, 0);
  }

  get playerBet() {
    return this.bets.find((b) => b.playerId === "me");
  }

  _clearPhaseTimer() {
    this._timers.forEach(clearTimeout);
    this._timers = [];
  }

  _nextPhase(phase) {
    if (!this.running) return;
    this._clearPhaseTimer();
    cancelAnimationFrame(this._rafId);
    this.phase = phase;

    if (phase === "betting") {
      this.roundId++;
      this.bets = [];
      this.lastResult = null;
    }
    this.emit({ type: "phase", phase, roundId: this.roundId });

    if (phase === "playing") {
      // Ждём finishGame от игры; fallback — по таймеру
      this.phaseEndsAt = performance.now() + this.phases.playing;
      this._startCountdown();
      this._timers.push(setTimeout(() => {
        if (this.phase !== "playing") return;
        this.finishGame({ timeout: true });
      }, this.phases.playing));
      return;
    }

    if (phase === "payout") {
      this.phaseEndsAt = performance.now() + this.phases.payout;
      this._startCountdown();
      this._timers.push(setTimeout(() => {
        if (this.phase !== "payout") return;
        this._nextPhase("idle");
      }, this.phases.payout));
      return;
    }

    if (phase === "betting") {
      this._spawnBots();
    }

    this.phaseEndsAt = performance.now() + this.phases[phase];
    this._startCountdown();
    this._timers.push(setTimeout(() => {
      if (this.phase !== phase) return;
      const next = { betting: "locking", locking: "playing", idle: "betting" }[phase];
      if (next) this._nextPhase(next);
    }, this.phases[phase]));
  }

  _startCountdown() {
    const loop = (now) => {
      if (!this.running) return;
      this.timeLeft = Math.max(0, this.phaseEndsAt - now);
      this.emit({ type: "tick", timeLeft: this.timeLeft, phase: this.phase });
      if (this.timeLeft > 0) this._rafId = requestAnimationFrame(loop);
    };
    this._rafId = requestAnimationFrame(loop);
  }

  _spawnBots() {
    if (this.botCount <= 0) return;
    const bettingMs = this.phases.betting;
    for (let i = 0; i < this.botCount; i++) {
      const delay = 500 + Math.random() * (bettingMs * 0.55 - 500);
      const name = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];
      const avatar = BOT_AVATARS[Math.floor(Math.random() * BOT_AVATARS.length)];
      const amount = BOT_AMOUNTS[Math.floor(Math.random() * BOT_AMOUNTS.length)];
      this._timers.push(setTimeout(() => {
        if (this.phase !== "betting") return;
        const bet = {
          playerId: `bot_${i}_${this.roundId}`,
          name,
          avatar,
          amount,
          pick: null,
          isBot: true,
        };
        this.bets.push(bet);
        this.emit({ type: "bet", bet });
      }, delay));
    }
  }
}

export function formatTimeLeft(ms) {
  return Math.max(0, Math.ceil(ms / 1000));
}