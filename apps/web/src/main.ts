import { createApp } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import App from './App.vue'
import Overview from './Overview.vue'
import NewRun from './NewRun.vue'
import Detail from './Detail.vue'
import History from './History.vue'
import Compare from './Compare.vue'
import Targets from './Targets.vue'
import 'element-plus/theme-chalk/base.css'
import 'element-plus/theme-chalk/dark/css-vars.css'
import 'element-plus/theme-chalk/el-message.css'
import 'element-plus/theme-chalk/el-input-number.css'
import 'element-plus/theme-chalk/el-input.css'
import 'element-plus/theme-chalk/el-icon.css'
import 'element-plus/theme-chalk/el-progress.css'
import './style.css'
const router = createRouter({
  history: createWebHashHistory(),
  scrollBehavior: (to, from) => (to.path === from.path ? false : { top: 0 }),
  routes: [
    { path: '/', component: Overview },
    { path: '/screen', component: () => import('./Screen.vue') },
    { path: '/trace-demo', component: () => import('./TraceDemo.vue') },
    { path: '/new', component: NewRun },
    { path: '/detail/:id', component: Detail },
    { path: '/history', component: History },
    { path: '/compare', component: Compare },
    { path: '/diagnostics', component: () => import('./Diagnostics.vue') },
    { path: '/targets', component: Targets },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
createApp(App).use(router).mount('#app')
