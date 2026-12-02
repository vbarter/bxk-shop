<script setup lang="ts">
import StoreLayout from '../components/app/StoreLayout.vue'
</script>

<template>
  <StoreLayout>
    <div class="app-page" style="text-align: center; padding-top: 72px">
      <span class="app-eyebrow">404 NOT FOUND</span>
      <h1 style="margin: 10px 0 8px; font-size: 26px">未找到该页面</h1>
      <p style="margin: 0 0 20px; color: var(--muted)">链接可能已变更，请返回订阅商城重新选择。</p>
      <RouterLink to="/" class="app-btn">返回商城首页</RouterLink>
    </div>
  </StoreLayout>
</template>
