const worker = 'http://127.0.0.1:8787';

module.exports = {
  devServer: {
    host: '127.0.0.1',
    proxy: {
      '^/api/': {
        target: worker,
        changeOrigin: true,
        ws: false,
        // Check the original origin before Vue CLI rewrites it for the Worker.
        bypass(req) {
          if (!req.url.startsWith('/api/')) return;
          const {host, origin} = req.headers;
          if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return false;
          if ((origin || req.method !== 'GET') && origin !== 'http://' + host) return false;
        },
        onProxyReq(proxyReq, req) {
          if (req.headers.origin) proxyReq.setHeader('origin', worker);
        },
      },
    },
  },
  publicPath: './',
};
