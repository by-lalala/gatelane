/** 路由总表（共享文件：只允许集成卡 T6 修改） */
export function createRouteTable() {
  return new Map();
}

export function registerRoutes(table, handlers) {
  if (handlers.exportHandler) table.set('GET /orders/export', handlers.exportHandler);
  return table;
}
