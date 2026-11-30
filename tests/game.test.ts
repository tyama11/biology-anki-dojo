import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PRINT_SCOPES, getOniRankInfo } from '../src/data.ts';
import {
    ONI_PENALTY_SECONDS,
    ONI_TIME_LIMIT,
    buildOniQuestion,
    buildStandardChoices,
    filterPairItems,
    filterSheetItems,
    getWeakestPrintAdvice,
    isAnswerMatch,
    isBonusCombo,
} from '../src/game-logic.ts';
import { createMemoryStore, createProgressStore } from '../src/storage.ts';
import type { OniQuestionFormat } from '../src/types.ts';

describe('biology-anki-dojo data & logic', () => {
    it('SHEET_ITEMS (>=4) and PAIR_ITEMS (>=3) cover prints 1 to 4', () => {
        for (const no of PRINT_SCOPES) {
            assert.ok(filterSheetItems(no).length >= 4, `sheet print ${no} should have >=4 items`);
            assert.ok(filterPairItems(no).length >= 3, `pair print ${no} should have >=3 items`);
        }
    });

    it('buildOniQuestion covers all 6 formats, 3-4 choices, no repeat of prevAnswer, and concise text', () => {
        const seenFormats = new Set<OniQuestionFormat>();
        let prev: string | null = null;
        let seed = 12345;
        const rng = () => {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            return seed / 0x100000000;
        };

        for (let i = 0; i < 100; i++) {
            const q = buildOniQuestion(prev, rng);
            seenFormats.add(q.format);

            const expectedChoices = q.format === 'error-fix' || q.format === 'reverse-desc' ? 3 : 4;
            assert.equal(q.choices.length, expectedChoices, `format ${q.format} should have ${expectedChoices} choices`);
            if (q.format === 'diagram-slot') {
                assert.ok(q.questionHtml.includes('<svg'), 'diagram-slot should include <svg>');
            }
            if (q.format === 'error-fix') {
                assert.ok(q.choices.some((c) => c.label === '⭕ このまま正しい'), 'error-fix should include keep-correct choice');
            }
            assert.ok(q.choices.some((c) => c.answer === q.correctAnswer));
            if (prev !== null) {
                assert.notEqual(q.correctAnswer, prev);
            }
            for (const c of q.choices) {
                assert.ok(c.label.length > 0 && c.label.length <= 45, `choice label too long: ${c.label}`);
            }
            prev = q.correctAnswer;
        }

        const expectedFormats: OniQuestionFormat[] = [
            'diagram-slot',
            'blank',
            'pair-term',
            'error-fix',
            'reverse-desc',
            'odd-one-out',
        ];
        for (const fmt of expectedFormats) {
            assert.ok(seenFormats.has(fmt), `missing oni format: ${fmt}`);
        }
    });

    it('progress store unlocks oni when all 8 normal stages (4 scopes x 2 categories) are cleared, even without easy', () => {
        const progress = createProgressStore(createMemoryStore());
        assert.equal(progress.getTotalClearedCount(), 0);
        assert.equal(progress.getNormalClearedCount(), 0);
        assert.equal(progress.isOniUnlocked(), false);

        let normalCleared = 0;
        for (const cat of ['sheet', 'pair'] as const) {
            for (const scope of PRINT_SCOPES) {
                assert.equal(progress.isStageCleared(cat, scope, 'normal'), false);
                progress.markStageCleared(cat, scope, 'normal');
                normalCleared += 1;
                assert.equal(progress.isStageCleared(cat, scope, 'normal'), true);
                assert.equal(progress.getNormalClearedCount(), normalCleared);
                assert.equal(progress.isOniUnlocked(), normalCleared === 8);
            }
            assert.equal(progress.getCategoryClearedCount(cat), 4);
        }

        assert.equal(progress.getOniBest(), null);
        progress.setOniBest(12);
        assert.equal(progress.getOniBest(), 12);

        const secretProgress = createProgressStore(createMemoryStore());
        assert.equal(secretProgress.isOniUnlocked(), false);
        secretProgress.unlockOniSecret();
        assert.equal(secretProgress.getTotalClearedCount(), 0);
        assert.equal(secretProgress.isOniUnlocked(), true);
    });

    it('buildStandardChoices includes decoy panels without duplicate labels', () => {
        for (const no of PRINT_SCOPES) {
            const sheetNormal = buildStandardChoices('sheet', no, 'normal');
            assert.equal(sheetNormal.length, filterSheetItems(no).length + 2);
            assert.equal(new Set(sheetNormal.map((c) => c.label)).size, sheetNormal.length);

            const pairEasy = buildStandardChoices('pair', no, 'easy');
            assert.equal(pairEasy.length, filterPairItems(no).length * 2 + 2);
            assert.equal(new Set(pairEasy.map((c) => c.label)).size, pairEasy.length);

            const pairNormal = buildStandardChoices('pair', no, 'normal');
            assert.equal(pairNormal.length, filterPairItems(no).length * 2 + 3);
            assert.equal(new Set(pairNormal.map((c) => c.label)).size, pairNormal.length);
        }
    });

    it('rank thresholds (34/26/16/0), ONI_TIME_LIMIT === 120, ONI_PENALTY_SECONDS === 5, and weakest print advice', () => {
        assert.equal(ONI_TIME_LIMIT, 120);
        assert.equal(ONI_PENALTY_SECONDS, 5);
        assert.equal(getOniRankInfo(34).rank, 'S');
        assert.equal(getOniRankInfo(33).rank, 'A');
        assert.equal(getOniRankInfo(26).rank, 'A');
        assert.equal(getOniRankInfo(25).rank, 'B');
        assert.equal(getOniRankInfo(16).rank, 'B');
        assert.equal(getOniRankInfo(15).rank, 'C');
        assert.equal(getOniRankInfo(0).rank, 'C');
        assert.equal(isBonusCombo(5), true);
        assert.equal(isBonusCombo(4), false);
        assert.equal(isAnswerMatch('青湖', 'アオコ'), true);
        assert.equal(isAnswerMatch('アオコ', '青湖'), true);
        assert.equal(isAnswerMatch('赤潮', 'アオコ'), false);
        assert.ok(getWeakestPrintAdvice({ '1': 0, '2': 0, '3': 0, '4': 0 }).includes('ミスなし'));
        assert.ok(getWeakestPrintAdvice({ '1': 1, '2': 3, '3': 0, '4': 1 }).includes('No.2'));
    });
});

describe('DOM & index.html integrity', () => {
    const rootDir = dirname(dirname(fileURLToPath(import.meta.url)));
    const html = readFileSync(join(rootDir, 'index.html'), 'utf8');
    const appTs = readFileSync(join(rootDir, 'src/app.ts'), 'utf8');

    it('3-tab DOM integrity, no "all" scope, #tab-oni hidden initially, every byId exists, and cache-busters match', () => {
        assert.equal(html.includes('value="all"'), false);
        assert.match(html, /id="tab-oni"[^>]*hidden/);
        for (const tab of ['sheet', 'pair', 'oni']) {
            assert.ok(html.includes(`data-tab="${tab}"`), `Missing tab data-tab="${tab}"`);
        }
        for (const m of appTs.matchAll(/byId(?:<[^>]+>)?\('([^']+)'\)/g)) {
            assert.ok(html.includes(`id="${m[1]}"`), `Missing id="${m[1]}"`);
        }
        const cssMatch = html.match(/href="css\/style\.css\?v=([^"]+)"/);
        const jsMatch = html.match(/<script type="module" src="js\/app\.js\?v=([^"]+)"><\/script>/);
        assert.ok(cssMatch?.[1], 'Missing css cache-buster');
        assert.equal(cssMatch?.[1], jsMatch?.[1]);
    });
});
