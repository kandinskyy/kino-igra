const categories = require('../shared/catalog-categories.json');
const superheroIds = new Set(require('../shared/superhero-catalog.json').works.map(work => work.id));
const superheroCharacters = require('../shared/superhero-characters.json');
const categoryIds = new Set(categories.map(category => category.id));
const specialIds = new Set(categories.filter(category => category.special).map(category => category.id));

function validCategorySelection(selection) {
  if (!Array.isArray(selection) || !selection.length || selection.some(id => !categoryIds.has(id))) return false;
  const unique = [...new Set(selection)];
  return !unique.some(id => specialIds.has(id)) || unique.length === 1;
}

function validCharacterUniverses(catalog, selection) {
  if (selection === null) return true;
  if (!Array.isArray(selection) || !selection.length) return false;
  const allowed = new Set(catalog.map(character => character.universe));
  return selection.every(id => typeof id === 'string' && allowed.has(id));
}

function filterCharacterUniverses(catalog, selection) {
  if (selection == null) return catalog;
  const allowed = new Set(selection);
  return catalog.filter(character => allowed.has(character.universe));
}

/** Work collections reference the movie catalog; characters use their own pool. */
function selectedCatalog(catalog, selection = ['films'], characterUniverses) {
  if (!validCategorySelection(selection)) throw Error('Особую категорию нельзя сочетать с обычными');
  if (selection.includes('superhero_characters')) {
    return filterCharacterUniverses(superheroCharacters, characterUniverses).map(character => ({ ...character }));
  }
  const uniqueIds = new Set();
  return catalog.filter(movie => {
    const selected = selection.includes('superheroes')
      ? superheroIds.has(movie.id) && ['films', 'series', 'cartoons'].includes(movie.category)
      : selection.includes(movie.category);
    if (!selected || uniqueIds.has(movie.id)) return false;
    uniqueIds.add(movie.id);
    return true;
  });
}

module.exports = { validCategorySelection, validCharacterUniverses, filterCharacterUniverses, selectedCatalog };
