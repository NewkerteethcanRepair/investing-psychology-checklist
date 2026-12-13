<template>
  <section
    class="panel cloud-panel"
    aria-label="云端同步"
  >
    <div>
      <h2 id="sync-title">
        日志存储
      </h2>
      <p
        id="cloud-status"
        aria-live="polite"
      >
        正在读取日志…
      </p>
    </div>
    <div class="cloud-actions">
      <button
        id="guest-mode"
        type="button"
        class="secondary hidden"
      >
        切换到游客
      </button>
      <button
        id="cloud-login"
        class="secondary hidden"
        type="button"
      >
        登录云端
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
    </div>
  </section>
</template>
