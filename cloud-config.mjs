// 由 workbuddy_cloud_service 返回的 publicConfig 生成；仅含可公开的客户端配置。
// 复用同一 applicationId 重新发布时，endpoint 保持稳定；不要在代码中手写其它域名。
export const publicConfig = Object.freeze({
  endpoint: 'https://zhijin-xingce-coach.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_IuIIIWoPzQX0yp94QFX7lD_bZzRSWlPoZmWFTguMYVQB4ES2nqT1e77',
});
