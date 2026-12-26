import { BookMarked, ClipboardPaste, Columns2, Dices, FileArchive, Library, Users, IdCard } from 'lucide-react';

export const prepTopics = [
  { id: 'reading', title: '双栏阅读与上传', summary: '并排阅读 PDF 或 Word，记住阅读位置。', icon: Columns2, keywords: 'DOCX 附件 暂停 断点续传 阅读记忆 目录 缩放' },
  { id: 'excerpts', title: '摘录与原文定位', summary: '在摘录和原文页之间双向跳转。', icon: BookMarked, keywords: '溯源 反向关联 本页关联 高亮 重新关联' },
  { id: 'paste', title: '智能粘贴与图片', summary: '整理 PDF 断行，粘贴截图并改名。', icon: ClipboardPaste, keywords: '复制 微信 纯文本 换行 图片入库 重命名' },
  { id: 'checks', title: '检定识别与掷骰', summary: '启用内置或自定义检定识别，点击骰式重掷。', icon: Dices, keywords: 'COC DND DC 豁免 高亮 技能 识别开关' },
  { id: 'attributes', title: '提取属性与快速建卡', summary: '选中属性，创建 NPC、怪物或角色卡。', icon: Users, keywords: 'COC DND 怪物属性 人物卡 角色 骰式 重掷' },
  { id: 'rules', title: '自定义规则包', summary: '下载星航示例，用 AI 或手动编辑 JSON，为新系统添加检定识别和属性提取。', icon: Library, keywords: '本机规则包 规则库 导入 导出 COC DND 修改 识别库 新建规则模板 独立系统 starship 提示词' },
  { id: 'cards', title: '角色卡模板与分享', summary: '新建独立系统的空白角色卡模板，设置计算字段，分享模板或整张卡。', icon: IdCard, keywords: '人物卡 规则库 导入 导出 JSON 扩展字段 属性映射 新建规则模板 自定义系统 星航 starship AI 提示词' },
  { id: 'documents', title: '备份与打包原文', summary: '按需附带文件，找回缺失的原文。', icon: FileArchive, keywords: '备团包 迁移 备份 导入 附件 重新关联' },
] as const;

export type PrepTopicId = typeof prepTopics[number]['id'];
