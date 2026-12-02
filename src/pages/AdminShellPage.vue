<script setup lang="ts">
import { computed } from 'vue'
import { NConfigProvider, NMessageProvider, darkTheme, zhCN, type GlobalThemeOverrides } from 'naive-ui'
import AdminPage from './AdminPage.vue'
import { colorTheme } from '../lib/theme'

const isDark = computed(() => colorTheme.value === 'dark')

const overrides = computed<GlobalThemeOverrides>(() =>
  isDark.value
    ? {
        common: {
          primaryColor: '#34d399',
          primaryColorHover: '#6ee7b7',
          primaryColorPressed: '#10b981',
          primaryColorSuppl: '#34d399',
          borderRadius: '8px',
          heightMedium: '36px',
          bodyColor: '#0c0c0e',
          cardColor: '#131316',
          modalColor: '#131316',
          popoverColor: '#1a1a1f',
          tableColor: '#131316',
          tableHeaderColor: '#18181c',
          inputColor: '#18181c',
          borderColor: 'rgba(255, 255, 255, 0.11)',
          dividerColor: 'rgba(255, 255, 255, 0.07)',
          textColorBase: '#f4f4f6',
          textColor1: '#f4f4f6',
          textColor2: '#b4b4be',
          textColor3: '#71717a',
          successColor: '#34d399',
          warningColor: '#fbbf24',
          errorColor: '#f87171',
          infoColor: '#d4d4d8',
        },
        Button: {
          textColorPrimary: '#0c0c0e',
          textColorHoverPrimary: '#0c0c0e',
          textColorPressedPrimary: '#0c0c0e',
          textColorFocusPrimary: '#0c0c0e',
        },
        DataTable: {
          thColor: '#18181c',
          tdColor: '#131316',
          tdColorHover: '#19191e',
          borderRadius: '8px',
        },
      }
    : {
        common: {
          primaryColor: '#16654e',
          primaryColorHover: '#11503d',
          primaryColorPressed: '#0d3f30',
          primaryColorSuppl: '#16654e',
          borderRadius: '8px',
          heightMedium: '36px',
          bodyColor: '#f7f8fa',
          cardColor: '#ffffff',
          modalColor: '#ffffff',
          popoverColor: '#ffffff',
          tableColor: '#ffffff',
          tableHeaderColor: '#f8f9fb',
          borderColor: '#dfe3ea',
          dividerColor: '#eceef2',
          textColorBase: '#0f172a',
          textColor1: '#0f172a',
          textColor2: '#334155',
          textColor3: '#64748b',
          successColor: '#059669',
          warningColor: '#b45309',
          errorColor: '#dc2626',
          infoColor: '#475569',
        },
        DataTable: {
          thColor: '#f8f9fb',
          tdColor: '#ffffff',
          tdColorHover: '#f8f9fb',
          borderRadius: '8px',
        },
      }
)
</script>

<template>
  <NConfigProvider :locale="zhCN" :theme="isDark ? darkTheme : null" :theme-overrides="overrides">
    <NMessageProvider>
      <AdminPage />
    </NMessageProvider>
  </NConfigProvider>
</template>
