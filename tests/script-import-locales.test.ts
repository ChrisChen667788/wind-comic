import { it, expect } from 'vitest';
import { isFullScriptInput, parseScript } from '@/lib/script-parser';

it.each([
  ['シーン１：駅前・昼', 'さくら「もう着いた？」', '駅前', 'さくら', 'もう着いた？'],
  ['장면 1: 서울역 - 낮', '김 민수: 도착했어요?', '서울역', '김 민수', '도착했어요?'],
  ['СЦЕНА 1. Вокзал — день', 'Анна-Мария: Ты уже здесь?', 'Вокзал', 'Анна-Мария', 'Ты уже здесь?'],
])('preserves scene and speaker in %s', (header, line, location, speaker, dialogue) => {
  const raw = [header, line, 'ИНТ. Кафе - НОЧЬ', 'Иван (OS): Пора идти.'].join('\n');
  expect(isFullScriptInput(raw)).toBe(true);
  const parsed = parseScript(raw);
  expect(parsed.rawText).toBe(raw);
  expect(parsed.scenes).toHaveLength(2);
  expect(parsed.scenes[0]).toMatchObject({ location, timeOfDay: '日', dialogues: [{ character: speaker, line: dialogue }] });
  expect(parsed.scenes[1].dialogues[0]).toMatchObject({ character: 'Иван', isOS: true });
  expect(parsed.characters.map(c => c.name)).toContain(speaker);
});
it('does not treat quoted prose as a scene', () => {
  expect(isFullScriptInput('彼女は「このシーンは好き」と言った。'.repeat(20))).toBe(false);
});
