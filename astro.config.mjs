import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import starlight from '@astrojs/starlight';

// One sidebar, translated per locale. Starlight reads `translations` on each
// item and picks the entry for the current language, so the same tree serves
// English at the root and Chinese under /zh/.
const zh = (text) => ({ 'zh-CN': text });

// The pages carry `## Heading {#anchor}` so the English and Chinese trees share
// anchors across languages. Astro has no such syntax by default, so this turns
// the trailing marker into the heading's hProperties.id; the title text keeps
// the rest.
function remarkExplicitHeadingIds() {
  return (tree) => {
    const walk = (node) => {
      if (node.type === 'heading' && node.children && node.children.length > 0) {
        const last = node.children[node.children.length - 1];
        if (last.type === 'text') {
          const m = last.value.match(/\s*\{#([\w-]+)\}\s*$/);
          if (m) {
            node.data = node.data || {};
            node.data.hProperties = node.data.hProperties || {};
            node.data.hProperties.id = m[1];
            last.value = last.value.slice(0, m.index).trimEnd();
          }
        }
      } else if (node.children) {
        node.children.forEach(walk);
      }
    };
    walk(tree);
  };
}

export default defineConfig({
  markdown: { processor: unified({ remarkPlugins: [remarkExplicitHeadingIds] }) },
  site: 'https://godicom-dev.github.io',
  integrations: [
    starlight({
      title: 'godicom-dev',
      description: 'DICOM for Go: datasets, Pixel Data, DIMSE and DICOMweb.',
      defaultLocale: 'root',
      locales: {
        root: { label: 'English', lang: 'en' },
        zh: { label: '中文', lang: 'zh-CN' },
      },
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/godicom-dev' }],
      editLink: {
        baseUrl: 'https://github.com/godicom-dev/godicom-dev.github.io/edit/main/',
      },
      lastUpdated: true,
      customCss: ['./src/styles/custom.css'],
      sidebar: [
        {
          label: 'Introduction',
          translations: zh('简介'),
          items: [
            { label: 'What is godicom-dev?', translations: zh('godicom-dev 是什么'), link: '/' },
            { label: 'Getting started', translations: zh('快速开始'), link: '/guide/getting-started/' },
            { label: 'The ecosystem', translations: zh('生态总览'), link: '/ecosystem/' },
          ],
        },
        {
          label: 'godicom',
          items: [
            { label: 'Getting started', translations: zh('入门'), link: '/godicom/' },
            {
              label: 'User guide',
              translations: zh('用户指南'),
              items: [
                { label: 'Datasets', translations: zh('数据集'), link: '/godicom/datasets/' },
                { label: 'Diagnostics', translations: zh('诊断'), link: '/godicom/diagnostics/' },
                { label: 'Pixel Data', translations: zh('Pixel Data'), link: '/godicom/pixel-data/' },
                { label: 'DICOM JSON', translations: zh('DICOM JSON'), link: '/godicom/json/' },
                { label: 'Logging', translations: zh('日志'), link: '/godicom/logging/' },
                { label: 'CLI', translations: zh('命令行工具'), link: '/godicom/cli/' },
                { label: 'Advanced datasets', translations: zh('专用数据集'), link: '/godicom/advanced/' },
              ],
            },
            { label: 'Examples', translations: zh('示例'), link: '/godicom/examples/' },
            { label: 'API reference', translations: zh('API 参考'), link: '/godicom/reference/' },
          ],
        },
        {
          label: 'gonetdicom',
          items: [
            { label: 'Getting started', translations: zh('入门'), link: '/gonetdicom/' },
            {
              label: 'Concepts',
              translations: zh('概念'),
              items: [
                { label: 'UIDs', translations: zh('UID'), link: '/gonetdicom/concepts/uids/' },
                {
                  label: 'The information model',
                  translations: zh('信息模型'),
                  link: '/gonetdicom/concepts/information-model/',
                },
                {
                  label: 'Application entities',
                  translations: zh('应用实体'),
                  link: '/gonetdicom/concepts/application-entity/',
                },
                {
                  label: 'Presentation contexts',
                  translations: zh('表示上下文'),
                  link: '/gonetdicom/concepts/presentation-contexts/',
                },
                {
                  label: 'Associations',
                  translations: zh('关联'),
                  link: '/gonetdicom/concepts/association/',
                },
              ],
            },
            {
              label: 'Presentation',
              translations: zh('表示层'),
              items: [
                {
                  label: 'Negotiation',
                  translations: zh('协商'),
                  link: '/gonetdicom/presentation/negotiation/',
                },
                {
                  label: 'Role selection',
                  translations: zh('角色选择'),
                  link: '/gonetdicom/presentation/role-selection/',
                },
                {
                  label: 'Private contexts',
                  translations: zh('私有上下文'),
                  link: '/gonetdicom/presentation/private-contexts/',
                },
              ],
            },
            {
              label: 'Events',
              translations: zh('事件'),
              items: [
                { label: 'Event types', translations: zh('事件类型'), link: '/gonetdicom/events/types/' },
                { label: 'Handlers', translations: zh('处理器'), link: '/gonetdicom/events/handlers/' },
              ],
            },
            {
              label: 'User guide',
              translations: zh('用户指南'),
              items: [
                { label: 'SCU — sending', translations: zh('SCU — 发送'), link: '/gonetdicom/scu/' },
                { label: 'SCP — serving', translations: zh('SCP — 提供服务'), link: '/gonetdicom/scp/' },
                { label: 'DICOMweb', translations: zh('DICOMweb'), link: '/gonetdicom/dicomweb/' },
              ],
            },
            {
              label: 'Examples',
              translations: zh('示例'),
              items: [
                {
                  label: 'Basic Worklist Management',
                  translations: zh('基本工作列表管理'),
                  link: '/gonetdicom/examples/basic-worklist/',
                },
                {
                  label: 'Query/Retrieve (Find)',
                  translations: zh('查询/检索（Find）'),
                  link: '/gonetdicom/examples/qr-find/',
                },
                {
                  label: 'Query/Retrieve (Get)',
                  translations: zh('查询/检索（Get）'),
                  link: '/gonetdicom/examples/qr-get/',
                },
                {
                  label: 'Query/Retrieve (Move)',
                  translations: zh('查询/检索（Move）'),
                  link: '/gonetdicom/examples/qr-move/',
                },
                { label: 'Storage', translations: zh('存储'), link: '/gonetdicom/examples/storage/' },
                {
                  label: 'Verification',
                  translations: zh('验证'),
                  link: '/gonetdicom/examples/verification/',
                },
              ],
            },
            {
              label: 'Tutorials',
              translations: zh('教程'),
              items: [
                { label: 'Write an SCU', translations: zh('写一个 SCU'), link: '/gonetdicom/tutorials/create-scu/' },
                { label: 'Write an SCP', translations: zh('写一个 SCP'), link: '/gonetdicom/tutorials/create-scp/' },
              ],
            },
            { label: 'API reference', translations: zh('API 参考'), link: '/gonetdicom/reference/' },
          ],
        },
        {
          label: 'Codecs',
          translations: zh('编解码库'),
          items: [
            { label: 'goopenjpeg — JPEG 2000 / HTJ2K', translations: zh('goopenjpeg — JPEG 2000 / HTJ2K'), link: '/goopenjpeg/' },
            { label: 'golibjpeg — JPEG / JPEG-LS', translations: zh('golibjpeg — JPEG / JPEG-LS'), link: '/golibjpeg/' },
            { label: 'gorle — RLE Lossless', translations: zh('gorle — RLE Lossless'), link: '/gorle/' },
          ],
        },
      ],
    }),
  ],
});
