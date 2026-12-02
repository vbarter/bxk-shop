import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'
import './styles/theme.css'
import './styles/controls.css'

const app = createApp(App).use(router)

router.isReady().finally(() => {
  app.mount('#app')
  document.documentElement.classList.remove('xb-js-boot')
})
