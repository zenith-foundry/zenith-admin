/**
 * 应用搭建域：独立业务台账的定义编译、设计、发布、运行时访问与审批提案。
 *
 * 用法：import { appBuilderContract } from '@zenith/shared/app-builder'
 * 注意：域入口不导出种子数据，seed 使用 '@zenith/shared/seed'。
 */
export * from './constants';
export * from './definition';
export * from './action-plan';
export * from './action-rules';
export * from './definition-compiler';
export * from './workbench';
export * from './page-context';
export * from './validation';
export * from './contracts';
export * from './permissions';
