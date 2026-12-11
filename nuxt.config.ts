export default defineNuxtConfig({
  compatibilityDate: '2026-04-01',
  modules: ['@pinia/nuxt', '@primevue/nuxt-module', '@unocss/nuxt'],
  primevue: {
    options: { unstyled: true },
    components: { include: ['Accordion', 'AccordionPanel', 'AccordionHeader', 'AccordionContent', 'Dialog'] },
  },
  css: ['~/assets/css/main.css'],
  routeRules: { '/': { redirect: '/dashboard' } },
  app: {
    head: {
      htmlAttrs: { lang: 'zh-CN' },
      meta: [{ name: 'theme-color', content: '#f7f7ef' }],
    },
  },
})
