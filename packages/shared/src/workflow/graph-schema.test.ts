import { describe, expect, it } from 'vitest';
import { workflowFlowDataSchema } from './graph-schema';
import {
  createWorkflowDefinitionSchema,
  updateWorkflowDefinitionSchema,
  createWorkflowTemplateSchema,
  updateWorkflowTemplateSchema,
  simulateWorkflowSchema,
  workflowHealthCheckSchema,
} from './validation';
import { importWorkflowDefinitionSchema } from './import-validation';
const graph = {
  nodes: [{ id: 'start', position: { x: 0, y: 0 }, data: { key: 'start', type: 'start', label: '开始' } }],
  edges: [],
};
describe('canonical workflow graph contract', () => {
  it.each([
    ['create definition', createWorkflowDefinitionSchema],
    ['update definition', updateWorkflowDefinitionSchema],
    ['import definition', importWorkflowDefinitionSchema],
    ['create template', createWorkflowTemplateSchema],
    ['update template', updateWorkflowTemplateSchema],
    ['simulation', simulateWorkflowSchema],
    ['health check', workflowHealthCheckSchema],
  ])('%s rejects a second persisted process model', (_name, schema) => {
    expect(schema.safeParse({ name: '测试', flowData: graph }).success).toBe(true);
    expect(schema.safeParse({ name: '测试', flowData: { ...graph, process: { initiator: {} } } }).success).toBe(false);
  });
  it('rejects incomplete graph nodes and unknown edge fields', () => {
    expect(
      workflowFlowDataSchema.safeParse({ nodes: [{ id: 'x', data: { type: 'approve' } }], edges: [] }).success,
    ).toBe(false);
    expect(
      workflowFlowDataSchema.safeParse({
        ...graph,
        edges: [{ id: 'e', source: 'start', target: 'start', branchProps: {} }],
      }).success,
    ).toBe(false);
  });

  it('rejects imported forms containing unsafe formulas', () => {
    const imported = importWorkflowDefinitionSchema.safeParse({
      name: '导入流程',
      flowData: graph,
      form: {
        name: '导入表单',
        schema: {
          fields: [
            {
              key: 'poc',
              type: 'formula',
              label: 'PoC',
              formula: 'SUM["constructor"]("return 1")()',
            },
          ],
        },
      },
    });
    expect(imported.success).toBe(false);
    if (!imported.success) {
      expect(imported.error.issues.some((issue) => issue.path.join('.') === 'form.schema')).toBe(true);
    }
  });
});
