import { describe, expect, it } from 'vitest';
import { evalFormula, findInvalidWorkflowFormulas, isValidWorkflowFormula, workflowFormulaUsesClock } from './formula';

describe('workflow formula safe interpreter', () => {
  it('evaluates arithmetic, logic, text, lookup and date formulas', () => {
    expect(evalFormula('{a} + {b} * 2', { a: 1, b: 3 })).toBe(7);
    expect(evalFormula('IF(AND({a} > 0, {b} > 0), 100, 200)', { a: 1, b: 2 })).toBe(100);
    expect(evalFormula('CONCAT({a}, "-", {b})', { a: 'x', b: 'y' })).toBe('x-y');
    expect(evalFormula('ROUND({a} / {b}, 2)', { a: 10, b: 3 })).toBe(3.33);
    expect(evalFormula('SUM({items.price})', { items: [{ price: 10 }, { price: 20 }] })).toBe(30);
    expect(evalFormula('DATEDIF({start}, {end}, "d")', { start: '2026-01-01', end: '2026-01-11' })).toBe(10);
    expect(evalFormula('2 ** 3', {})).toBe(8);
    expect(workflowFormulaUsesClock('NOW()')).toBe(true);
    expect(workflowFormulaUsesClock('TODAY()')).toBe(true);
    expect(workflowFormulaUsesClock('{a} + 1')).toBe(false);
  });

  it('rejects member access and Function constructor sandbox escapes', () => {
    const payloads = [
      'SUM["constructor"]("return 123")()',
      'SUM["constructor"]("return process.version")()',
      'SUM.constructor("return 123")()',
      'SUM.prototype',
      'constructor("return 1")()',
      'globalThis.process',
      'window.location',
      '({})["constructor"]',
      'R["constructor"]',
      'R[0].constructor',
      'SUM({a}) + fetch("x")',
      'SUM["constr" + "uctor"]("return 1")()',
    ];
    for (const payload of payloads) {
      expect(isValidWorkflowFormula(payload), payload).toBe(false);
      expect(evalFormula(payload, { a: 1 }), payload).toBeNull();
    }
  });

  it('still accepts strings containing suspicious words or brackets', () => {
    expect(evalFormula('CONCAT("constructor", {a})', { a: '!' })).toBe('constructor!');
    expect(evalFormula('CONCAT("[]", {a})', { a: '!' })).toBe('[]!');
  });

  it('rejects malformed or unsupported syntax', () => {
    expect(evalFormula('SUM({a},', { a: 1 })).toBeNull();
    expect(evalFormula('(((', {})).toBeNull();
    expect(evalFormula('{a}; 1', { a: 1 })).toBeNull();
    expect(evalFormula('{a} + `x`', { a: 1 })).toBeNull();
    expect(evalFormula('(() => 1)()', {})).toBeNull();
  });

  it('finds invalid formulas recursively across form fields', () => {
    const invalid = findInvalidWorkflowFormulas([
      {
        key: 'detail',
        type: 'detail',
        label: '明细',
        children: [
          {
            key: 'amount',
            type: 'formula',
            label: '金额',
            formula: 'SUM["constructor"]("return 1")()',
          },
        ],
      },
      {
        key: 'group',
        type: 'group',
        label: '分组',
        children: [
          {
            key: 'note',
            type: 'text',
            label: '备注',
            validationFormula: 'CONCAT({note}, ")")',
          },
        ],
      },
    ]);
    expect(invalid).toEqual([
      {
        fieldKey: 'amount',
        fieldLabel: '金额',
        property: 'formula',
        formula: 'SUM["constructor"]("return 1")()',
      },
    ]);
  });
});
