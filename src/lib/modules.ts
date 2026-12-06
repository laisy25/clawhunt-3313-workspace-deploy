// 工作台壳的导航模型。模块来自本期范围（会员数据中台、知识库、资源对接、招商、驾驶舱等），
// 本单只交付外壳，各模块内容由后续工单填充，这里给出可点击的占位入口。

export type ModuleStatus = 'ready' | 'stub' | 'planned';

export interface WorkbenchModule {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly status: ModuleStatus;
  readonly route: string;
  readonly owner: string;
}

export const MODULES: readonly WorkbenchModule[] = Object.freeze([
  {
    id: 'crm',
    title: '会员数据中台',
    summary: '会员档案、组织架构与合同期，按 org_id 隔离。',
    status: 'ready',
    route: '/members',
    owner: '数据与权限组',
  },
  {
    id: 'knowledge',
    title: '知识库 / SOP',
    summary: 'SOP 文档与版本，支持按岗位检索。',
    status: 'ready',
    route: '/knowledge',
    owner: '运营组',
  },
  {
    id: 'matching',
    title: '资源对接',
    summary: '供需卡片与商机流转，落库前走审批。',
    status: 'stub',
    route: '/matching',
    owner: '资源组',
  },
  {
    id: 'sales',
    title: '招商工作台',
    summary: '线索池、跟进记录与转化漏斗。',
    status: 'stub',
    route: '/sales',
    owner: '招商组',
  },
  {
    id: 'dashboard',
    title: '管理驾驶舱',
    summary: '空间出租率、会员活跃与商机指标。',
    status: 'planned',
    route: '/dashboard',
    owner: '管理层',
  },
]);

const STATUS_LABEL: Record<ModuleStatus, string> = {
  ready: '可用',
  stub: '接口桩',
  planned: '规划中',
};

export function statusLabel(status: ModuleStatus): string {
  return STATUS_LABEL[status];
}

export function findModule(id: string): WorkbenchModule | undefined {
  return MODULES.find((m) => m.id === id);
}

export function readyModules(): readonly WorkbenchModule[] {
  return MODULES.filter((m) => m.status === 'ready');
}
