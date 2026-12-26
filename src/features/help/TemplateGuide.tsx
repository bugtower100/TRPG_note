import { useRef, useState } from 'react';
import { Check, Copy, Download, IdCard, Library } from 'lucide-react';
import { starshipExample } from '../rule-library/customExample';
import { downloadJson } from '../rule-library/rulePack';

const customPrompt = `请参照下方星航示例，为“TRPG 模组笔记”制作独立系统的 .rules.json 规则包。
我的需求【新系统叫“巡夜”，system 用 nightwatch。角色卡有文字字段“职务”，默认“巡夜人”。数字字段“警觉”“胆识”“身手”默认都是 2。“戒备”为警觉加胆识。支持从“阿禾 警觉 4 胆识 3 身手 2”提取属性。“追踪检定”和“寻迹检定”都提示“追踪检定”，单独写“寻迹”不触发。】

保留 format="trpg-note-rules" 和数字 version=1。换用独立的 id、system、name 和字符串 revision。id 和 system 用 1 至 64 位英文字母、数字、短横线或下划线，以字母或数字开头，避开 coc7 和 dnd5e。清除星航专用内容，不写玩家资料。
template.groups 有 1 至 12 个分组，各有 title、columns（1 至 4）及 fields（1 至 32 项）。字段有 key、label、type。key 在所有分组内唯一，用英文字母开头，只含英文字母、数字或下划线。text 和 number 是录入项。defaults 用与字段类型一致的初始值，bindings 将提取的标准属性名映射到录入项。两处路径仅用已声明的 "extra.字段key"。
calculated 字段只在 sum 数组中引用 1 至 32 个 number 录入项的 extra 路径。可加 offset，再除以 divideBy（至少为 1），结果向下取整。计算字段不写进 defaults 或 bindings，不用脚本或表达式。
若只要求空白模板，省去 recognition 和 attributes。需要识别时，按示例填写 recognition。用“标准名|别名”并去重，patterns 用文字和已定义的词表占位符，hint 只引用匹配中出现的变量。attributes.fields 首个名称须对应 bindings 的标准名，skillTerms 指向技能词表。sample 包含至少三项不同的属性数值和一句检定。
信息不足时先问我。核对路径、类型和正反例后，只返回一个完整可解析的 JSON 对象，控制在 256 KB 以内，不加注释、代码围栏或说明。

${JSON.stringify(starshipExample, null, 2)}`;

const prompts = {
  rules: `请为“TRPG 模组笔记”制作一份可导入的识别规则包。先读取我附上的 .rules.json 或下方的完整 JSON。
我的需求【基于 COC 7 版，把“搜寻”作为“侦查”的别名。让“困难搜寻检定”与“困难侦查检定”得到相同提示，单独写“搜寻房间”不要触发检定。新包名为“调查组规则”。】

如果改现有系统，保留 system 及未涉及的所有词表、分类、属性和模板，给新包独立的 id 和 name。如果我明确要做全新系统，使用独立的 system，只制作 recognition，按我提供的术语和例句重写，去掉旧系统的 attributes 和 template。
保留 format="trpg-note-rules" 和数字 version=1，revision 用字符串。id 和 system 用英文字母开头，只用英文字母、数字、短横线、下划线。
recognition 中保留 sample、terms 和 categories。别名用“标准名|别名”，同一词表内去重。patterns 用普通文字和已定义的 {词表名}、{number}、{dice}，不要写正则。hint 只引用每条匹配写法都有的变量或 {match}。分类 id 唯一，enabled 为布尔值，color 为六位十六进制色值并带 #。不要自行添加骰令。
用我的正反例检查规则，把正例写入 sample。若缺少原文件或规则含义不明确，先问我。确认后只返回一个完整、可解析、256 KB 以内的 JSON 对象，不加注释、代码围栏、解释或省略号。`,
  cards: `请根据我附上的 .rules.json 或下方的完整 JSON，为“TRPG 模组笔记”制作一份可导入的空白角色卡模板。
我的需求【保留原有字段，新增“意志资源”分组，分两列显示。增加数字字段“决心”，key 用 resolve，默认值为 3。如果文件带识别规则，还要能从“力量 55 敏捷 60 决心 5”提取决心并填入 5。新包名为“调查组角色卡”。】

保留 format="trpg-note-rules"、数字 version=1 和原 system，换用新的英文 id、名称和字符串 revision。保留原有 template.bindings、defaults、groups 及其他未要求改动的数据。独立自定义系统的路径仅可指向已声明的 extra 录入项。只输出规则包，不生成玩家数据。
新字段追加到 template.groups。每组提供 title、columns（1 到 4）和 fields。每个字段有 key、label、type。key 在全部分组内唯一，以英文字母开头，只含英文字母、数字和下划线。录入字段用 number 或 text。在 defaults 中使用扁平路径键，如 "extra.resolve": 3，值的类型要匹配。在 bindings 中把标准属性名映射到对应路径，如 "决心": "extra.resolve"。不要发明内置属性路径。
若原文件含 recognition 和 attributes，按需求在 attributes.fields 中补充属性及别名，如“决心|RES”，第一个名称须和 bindings 一致。仅有模板时不新增识别规则或 attributes。
核对所有字段、路径、类型和重复项。若缺少原文件或信息不足，先问我。确认后只返回一个完整、可解析、256 KB 以内的 JSON 对象，不加注释、代码围栏、解释或省略号。`,
};

type Topic = keyof typeof prompts;

function PromptBlock({ title, prompt, custom = false }: { title: string; prompt: string; custom?: boolean }) {
  const text = useRef<HTMLTextAreaElement>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopyState('copied');
    } catch {
      // Some LAN browsers disable the Clipboard API on plain HTTP.
      text.current?.focus();
      text.current?.select();
      setCopyState('manual');
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-theme bg-theme-card p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">{title}提示词</strong>
        <button type="button" onClick={copyPrompt} className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm text-white hover:bg-primary-dark">
          {copyState === 'copied' ? <Check size={15} /> : <Copy size={15} />}{custom ? '复制新系统提示词' : '复制提示词'}
        </button>
      </div>
      <textarea ref={text} readOnly value={prompt} aria-label={custom ? '新系统 AI 提示词' : 'AI 提示词'} rows={7}
        className="block w-full resize-y rounded-md border border-theme bg-transparent p-3 text-sm leading-6" />
      <div role="status" className="mt-1 text-xs theme-text-secondary">
        {copyState === 'copied' && '提示词已复制'}
        {copyState === 'manual' && '请长按选中文字或使用系统快捷键复制。'}
      </div>
    </div>
  );
}

export default function TemplateGuide({ topic, onOpen }: { topic: Topic; onOpen: (topic: Topic) => void }) {
  const cards = topic === 'cards';
  return <>
    <div className="flex flex-wrap gap-2" role="group" aria-label="制作目标">
      <button type="button" className="manual-inline-action" aria-pressed={!cards} onClick={() => onOpen('rules')}>
        <Library size={16} />制作识别规则
      </button>
      <button type="button" className="manual-inline-action" aria-pressed={cards} onClick={() => onOpen('cards')}>
        <IdCard size={16} />制作角色卡模板
      </button>
    </div>
    <h3>新建独立系统的角色卡模板</h3>
    <ol>
      <li>打开“设置 → 基本设置 → 规则库 → 本机规则包”，点“新建规则模板”。可直接用星航示例试建一张空白卡。</li>
      <li>填写自定义系统标识、模板名称和版本，按需修改“模板 JSON”，点“保存模板”。系统标识如 <code>starship</code>，同一系统的不同模板和识别规则共用此标识。<code>coc7</code> 和 <code>dnd5e</code> 留给内置系统。</li>
      <li>在“角色卡 → 新建角色卡”输入姓名，选择模板，点“创建”。星航船员的职务默认为领航员，反应 2、观察 2、技术 1，应变由反应加观察得到 4。</li>
    </ol>
    <p>新建只保存空白模板。以后可在“本机规则包”展开它，点“编辑模板”修改，或点右侧“导出”把模板带到其他设备。</p>
    <p>每张卡都会保留建卡时的模板。更新或删除本机模板后，旧卡仍能编辑。分享已填写的角色卡时，点“导出卡片”并保留“附带当前模板”，对方就能直接导入。</p>
    <h3>给新系统加上检定识别和属性提取</h3>
    <button type="button" className="manual-inline-action" onClick={() => downloadJson(starshipExample.id + '.rules.json', starshipExample)}>
      <Download size={16} />下载星航示例规则包
    </button>
    <p>点“导入规则包”打开示例，保留“识别规则”和“角色卡模板”两项。已建好星航模板时也可只勾选“识别规则”。预览中“领航检定”应提示“引航检定”。确认后点“导入并启用”。</p>
    <pre><code>{starshipExample.recognition.sample}</code></pre>
    <p>将当前模组设为“自动匹配已启用规则”或“星航船员示例”。把上面三行粘到笔记中，点“提取属性 → 快速建卡”，选星航模板。核对林岚的反应 4、观察 3、技术 2，应变应为 7。</p>
    <details className="my-3">
      <summary className="cursor-pointer font-medium text-primary">用 AI 制作新系统 · 展开提示词</summary>
      <p>提示词已附完整星航示例。把【】中的内容换成自己的规则，若只想制作空白卡，请注明“仅制作空白模板”。将结果存为 UTF-8 的 <code>.rules.json</code> 文件，导入后按上面的步骤试用。</p>
      <PromptBlock title="独立系统" prompt={customPrompt} custom />
    </details>
    <h3>修改已有规则或模板 · 第一步，导出一份样本</h3>
    <p>在“设置 → 基本设置 → 规则库 → 本机规则包”中，点要参考的规则包右侧的“导出”。下面的例子使用 COC 7 版。</p>
    {cards ? <p>只改空白卡时，勾选“角色卡模板”，取消“识别规则”。想让新属性也能从原文自动填入，就两项都勾选。修改已有模板时沿用原来的系统标识。</p>
      : <p>只勾选“识别规则”。如果要为全新的系统做检定识别，也可以直接使用下方的“寻迹示例”，给 AI 提供新系统名称、术语和检定例句。</p>}
    <p>点“导出 JSON”，保留原始 <code>.rules.json</code>。角色卡页的“导出卡片”会生成含人物资料的 <code>.card.json</code>，制作模板无需发送它。</p>
    <h3>第二步，把样本和提示词发给 AI</h3>
    <p>在你使用的 AI 对话中上传样本，或用文本编辑器打开文件，把全文粘在提示词末尾。把【】中的例子换成自己的需求，也可以先照例子试一次。</p>
    {cards
      ? <p>写清分组名、字段名、填文字还是数字、初始值，以及原文里可能出现的写法。例如“新增数字字段压力，默认 0，原文可能写作压力 2 或 Stress 2”。</p>
      : <p>做全新系统时，可以把【】中的内容换成“新系统叫星航。引航和领航是同一技能，遇到‘领航检定’时提示‘引航检定’，单写‘领航员’时不要触发”。</p>}
    <PromptBlock title={cards ? '角色卡模板' : '识别规则'} prompt={prompts[topic]} />
    <h3>第三步，导入并检查结果</h3>
    <p>将 AI 返回的完整 JSON 用纯文本编辑器另存为 UTF-8 文件，例如 <code>my-group.rules.json</code>。回到“本机规则包”，点“导入规则包”。若有同名提示，先用新名称另存副本。测试时请用自己提供的例句。下面以提示词里的 COC 需求为例。</p>
    {cards ? <p>只含模板时点“导入模板”。回到“角色卡”，选择新模板，建一张测试卡，检查“决心”是否为 3。若也导入了识别规则，先在预览里试“力量 55 敏捷 60 决心 5”，再“导入并启用”，用快速建卡确认“决心”为 5。已有角色卡保持原样。</p>
      : <p>在“试一下识别效果”中分别输入“困难搜寻检定”和“搜寻房间”。前一句应提示侦查检定，后一句不应命中。确认后点“导入并启用”。同一系统只启用一份识别规则，随时可以切回原包。</p>}
    <p className="manual-notice">导入报错时，把完整报错和刚生成的 JSON 发回同一对话，请 AI 只修正报错处并重新输出完整文件。不要把整份规则包粘进“编辑模板”，那里只接收 <code>template</code> 内部的对象。</p>
  </>;
}
