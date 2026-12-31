import assert from "node:assert/strict";
import { test } from "node:test";
import { TypingGuard } from "../lib/typing-guard.ts";

interface Field { there: boolean }
const start = () => {
  const field: Field = { there: true };
  return { field, guard: new TypingGuard<Field>((f) => f.there) };
};
const press = (guard: TypingGuard<Field>, keys: string[], field: Field | null) => keys.map((key) => guard.isStray(key, field));

test("the rest of a word typed into a field that went away is no shortcut", () => {
  const { field, guard } = start();
  assert.deepEqual(press(guard, ["A", "s"], field), [false, false]);
  field.there = false;
  assert.deepEqual(press(guard, ["u", "s", " ", "ArrowLeft", "4"], null), [true, true, true, true, true]);
  // The Enter that was meant to finish the word is left out too. After it, keys are shortcuts again.
  assert.deepEqual(press(guard, ["Enter", "s"], null), [true, false]);
});

test("a field that goes away before its first letter counts too", () => {
  const { field, guard } = start();
  guard.enter(field);
  field.there = false;
  assert.deepEqual(press(guard, ["s", "Enter", "s"], null), [true, true, false]);
});

test("a person who leaves a field has their shortcuts back at once", () => {
  for (const key of ["Tab", "Enter", "Escape"]) {
    const { field, guard } = start();
    press(guard, ["A", key], field);
    field.there = false;
    assert.equal(guard.isStray("s", null), false, key);
  }
  const { field, guard } = start();
  press(guard, ["A"], field);
  // The focus was moved while the field is still there, for example by a screen reader.
  assert.equal(guard.isStray("s", null), false);
  press(guard, ["A"], field);
  field.there = false;
  guard.leave();
  assert.equal(guard.isStray("s", null), false);
});

test("Tab and the browser's own keys work all the time", () => {
  const { field, guard } = start();
  press(guard, ["A"], field);
  field.there = false;
  assert.deepEqual(press(guard, ["F5", "Shift", "Tab", "s"], null), [false, false, false, false]);
});
