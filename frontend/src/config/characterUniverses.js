import universeOptions from '../../../shared/character-universes.json' with {type: 'json'};

export {universeOptions};

export function characterUniverseMinimum(mode, categories) {
  if (mode === 'kinonames') return 25;
  return categories?.includes('superhero_characters') ? 5 : 0;
}

export function characterUniverseCount(value) {
  return universeOptions.reduce((total, {id, count}) => total + (value == null || value.includes(id) ? count : 0), 0);
}

export function characterUniverseShortage(value, minimum) {
  return minimum > 0 && characterUniverseCount(value) < minimum;
}

export function characterUniverseRequirement(minimum) {
  return `Для начала игры выберите вселенные, в которых суммарно не менее ${minimum} персонажей.`;
}
