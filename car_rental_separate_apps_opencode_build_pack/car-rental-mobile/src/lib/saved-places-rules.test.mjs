import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SAVED_PLACES,
  SAVED_PLACE_DEFAULTS,
  isUsableSavedPlace,
  removeSavedPlace,
  sanitizeStoredSavedPlaces,
  upsertSavedPlace,
  validateSavedPlaceInput,
} from './saved-places-rules.ts';

test('saved place validation trims and validates label and address', () => {
  assert.deepEqual(validateSavedPlaceInput({ label: '  Gym  ', address: '  Main  Road  ' }), {
    ok: true,
    label: 'Gym',
    address: 'Main Road',
  });
  assert.equal(validateSavedPlaceInput({ label: 'A', address: 'Main Road' }).ok, false);
  assert.equal(validateSavedPlaceInput({ label: 'Gym', address: 'abc' }).ok, false);
  assert.equal(
    validateSavedPlaceInput({ label: 'Gym', address: 'Not set yet' }).ok,
    false,
  );
  assert.equal(
    validateSavedPlaceInput({ label: 'Gym', address: 'x'.repeat(200) }).ok,
    false,
  );
});

test('upsert fills Home/Work defaults in place and appends new places', () => {
  const defaults = SAVED_PLACE_DEFAULTS.map((place) => ({ ...place }));
  assert.equal(isUsableSavedPlace(defaults[0]), false);

  const home = upsertSavedPlace(
    defaults,
    { label: 'home', address: 'Plot 12, Kondapur, Hyderabad' },
    () => 'new_id',
  );
  assert.equal(home.ok, true);
  if (!home.ok) return;
  assert.equal(home.updated, true);
  assert.equal(home.places.length, 2);
  assert.equal(home.places[0].id, 'home');
  assert.equal(home.places[0].label, 'Home');
  assert.equal(home.places[0].address, 'Plot 12, Kondapur, Hyderabad');
  assert.equal(isUsableSavedPlace(home.places[0]), true);

  const gym = upsertSavedPlace(
    home.places,
    { label: 'Gym', address: 'Hitech City Road' },
    () => 'new_id',
  );
  assert.equal(gym.ok, true);
  if (!gym.ok) return;
  assert.equal(gym.updated, false);
  assert.equal(gym.places.length, 3);
  assert.equal(gym.places[2].id, 'new_id');
  assert.equal(removeSavedPlace(gym.places, 'new_id').length, 2);

  const full = Array.from({ length: MAX_SAVED_PLACES }, (_, i) => ({
    id: `p${i}`,
    label: `Place ${i}`,
    address: `Address ${i}`,
  }));
  const overflow = upsertSavedPlace(
    full,
    { label: 'Extra', address: 'Somewhere Road' },
    () => 'x',
  );
  assert.equal(overflow.ok, false);
});

test('stored saved places sanitize invalid JSON and duplicate ids', () => {
  assert.equal(sanitizeStoredSavedPlaces('not-json'), null);
  assert.deepEqual(sanitizeStoredSavedPlaces('[]'), []);
  assert.deepEqual(
    sanitizeStoredSavedPlaces(
      JSON.stringify([
        { id: 'home', label: 'Home', address: 'Kondapur' },
        { id: 'home', label: 'Duplicate', address: 'Elsewhere' },
        { id: '', label: 'Broken', address: 'Nowhere' },
      ]),
    ),
    [{ id: 'home', label: 'Home', address: 'Kondapur' }],
  );
});
