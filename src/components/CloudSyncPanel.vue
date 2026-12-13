<template>
  <section
    class="panel cloud-panel"
    aria-label="云端同步"
  >
    <div>
      <h2>云端同步</h2>
      <p
        id="cloud-status"
        aria-live="polite"
      >
        正在验证 Cloudflare Access 身份并读取交易记录…
      </p>
    </div>
    <button
      id="cloud-login"
      class="secondary hidden"
      type="button"
    >
      刷新并重试
    </button>
    <div
      id="cloud-user-controls"
      class="cloud-actions hidden"
    >
      <button
        id="cloud-logout"
        class="secondary"
        type="button"
      >
        退出登录
      </button>
    </div>
  </section>
</template>
