App({
  globalData: {
    // 由 pages/connect 写入，control 页读取后立即清空（密码不长期驻留）
    session: null,
  },
});
