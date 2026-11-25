import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseChecklistDuration } from '../src/lib/checklist-duration';

test('recognizes explicit minute and hour suffixes without changing unrelated numbers', () => {
  for (const suffix of ['5min', '5mim', '5m', '5 MIN', '5 minutos']) {
    assert.deepEqual(parseChecklistDuration(`Limpar quarto ${suffix}`), { title: 'Limpar quarto', minutes: 5 });
  }
  assert.deepEqual(parseChecklistDuration('Estudar 1h 30min'), { title: 'Estudar', minutes: 90 });
  assert.deepEqual(parseChecklistDuration('Estudar 1h30mim'), { title: 'Estudar', minutes: 90 });
  assert.deepEqual(parseChecklistDuration('Ler 1984 2h'), { title: 'Ler 1984', minutes: 120 });
  for (const title of ['Ler 1984', '5min', 'Treinar 5 vezes', 'Treinar -5min', 'Enviar email', 'Caminhar 1.5h']) {
    assert.equal(parseChecklistDuration(title), null, title);
  }
  assert.equal(parseChecklistDuration('Teste 0min')?.minutes, 0, 'the form must validate zero instead of silently treating it as a title');
});
