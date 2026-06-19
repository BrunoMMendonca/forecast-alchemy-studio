function seededRandom(seed) {
  let state = Number(seed) >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export class GridSearchStrategy {
  constructor() {
    this.id = 'grid';
  }

  select(candidates) {
    return [...candidates];
  }
}

export class RandomSearchStrategy {
  constructor({ seed = 42, maxCandidates = 50 } = {}) {
    this.id = 'random';
    this.seed = Number(seed) || 42;
    this.maxCandidates = Math.max(1, Number(maxCandidates) || 50);
  }

  select(candidates) {
    if (candidates.length <= this.maxCandidates) return [...candidates];
    const random = seededRandom(this.seed);
    const shuffled = [...candidates];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(random() * (index + 1));
      [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
    }
    return shuffled.slice(0, this.maxCandidates);
  }
}

export function createSearchStrategy(config = {}) {
  const strategy = config.searchStrategy || 'grid';
  if (strategy === 'grid') return new GridSearchStrategy();
  if (strategy === 'random') {
    return new RandomSearchStrategy({
      seed: config.randomSeed,
      maxCandidates: config.randomCandidates
    });
  }
  throw new Error(`Unsupported search strategy: ${strategy}`);
}
