module.exports = {
  publicPath: './',
  // 本地迁移时临时挂载的腾讯云旧客户端不能随 D1 站点发布。
  chainWebpack(config) {
    if (config.plugins.has('copy')) {
      config.plugin('copy').tap(args => {
        args[0].patterns[0].globOptions.ignore.push('**/legacy-export/**');
        return args;
      });
    }
  }
};
