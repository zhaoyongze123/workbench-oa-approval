/** 数据库依赖标识属于存储装配边界，避免共用校验服务反向依赖模板服务。 */
export const DB_CONTEXT = Symbol('DB_CONTEXT');
