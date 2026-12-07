/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Circular dependencies across src/ make modular boundaries brittle.',
      from: { path: '^src/' },
      to: { circular: true },
    },
    {
      name: 'no-business-controller-to-db',
      severity: 'error',
      comment: 'Business controllers must call domain services instead of accessing src/db directly.',
      from: {
        path: '^src/workbench/.*\\.controller\\.ts$',
        pathNot: '^src/workbench/health\\.controller\\.ts$',
      },
      to: { path: '^src/db/' },
    },
    {
      name: 'no-workflow-to-domain-or-transport',
      severity: 'error',
      comment: 'Workflow adapter/compiler must stay independent of controllers, approval domain, and db.',
      from: { path: '^src/workflow/' },
      to: { path: '^src/(workbench|approval|db)/' },
    },
    {
      name: 'no-service-to-controller',
      severity: 'error',
      comment: 'Domain services must never depend on transport controllers.',
      from: { path: '^src/approval/' },
      to: { path: '^src/workbench/.*\\.controller\\.ts$' },
    },
    {
      name: 'no-src-to-test',
      severity: 'error',
      comment: 'Production source files must never import test files.',
      from: { path: '^src/' },
      to: { path: '^(test|e2e)/' },
    },
  ],
  options: {
    doNotFollow: {
      path: 'node_modules',
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: 'tsconfig.json',
    },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
      mainFields: ['main', 'types', 'typings'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'],
    },
  },
};
