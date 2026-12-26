import { ArrowRight, Download } from 'lucide-react';
import { downloadBlob } from '../../utils/fileDownload';
import { isAndroidOffline } from '../../utils/offlineMode';
import { prepTopics, type PrepTopicId } from './updateTopics';
import TemplateGuide from './TemplateGuide';

const sampleRules = `{
  "format": "trpg-note-rules",
  "version": 1,
  "id": "trail-demo",
  "system": "trail",
  "name": "寻迹示例",
  "revision": "1.0",
  "recognition": {
    "sample": "在溪边做一次追踪检定。",
    "terms": { "skill": ["寻迹|追踪", "辨向"] },
    "categories": [{
      "id": "outdoors",
      "name": "野外技能",
      "enabled": true,
      "color": "#479578",
      "rules": [{
        "patterns": ["{skill}检定"],
        "hint": "野外技能 · {skill}"
      }]
    }]
  }
}`;

const sampleField = `{
  "title": "意志资源",
  "columns": 2,
  "fields": [
    { "key": "resolve", "label": "决心", "type": "number" }
  ]
}`;

export default function PrepTutorial({ id, onOpen }: { id: PrepTopicId; onOpen: (id: PrepTopicId) => void }) {
  const related = (next: PrepTopicId) => (
    <button type="button" className="manual-inline-action" onClick={() => onOpen(next)}>
      {prepTopics.find(item => item.id === next).title} <ArrowRight size={16} />
    </button>
  );

  switch (id) {
    case 'reading': return <>
      <h3>第一次打开原文</h3>
      <ol>
        <li>以 GM 或副 GM 身份进入模组，打开一条地点或角色资料，点右上角“双栏备团”。窄屏下用“笔记”和“原文”切换。</li>
        <li>右侧点“上传文档”，拖入或多选 <code>.pdf</code>、<code>.docx</code> 文件。单个文件上限 512 MB。旧版 <code>.doc</code> 请先在 Word 里另存为 DOCX。</li>
        <li>上传完成后点“打开文档”，选择文件。再点标签旁的“＋”可打开第二份文档。左侧切换角色、怪物或地点时，右侧可以接着读。</li>
      </ol>
      <h3>上传很慢怎么办？</h3>
      <p>在上传队列查看进度和速度。点暂停可暂时让出带宽，点“继续上传”从已确认的进度接着传。收起队列后上传仍会继续。刷新后若队列消失，请在同一模组重新选择原文件，系统会检查可续传的进度。</p>
      <h3>翻页、搜索与缩放</h3>
      <p>在页码框输入数字并按 Enter 跳页。用放大镜查找关键词，用加减号缩放或点“适应宽度”。有书签的 PDF 还可以从目录跳转。Word 按预览排版分页，页码可能与桌面 Word 略有差异。</p>
      <p>拖动中间的分隔线调整宽度。想看大图时可最大化原文，再点“还原双栏”。</p>
      <h3>下次怎样接着读？</h3>
      <p>退出模组前保留标签。再次进入仍是单栏，点“双栏备团”才会恢复标签顺序、当前文档、各自的阅读位置和缩放。切回单栏也会保留记录。点标签上的“×”会忘记该标签，关完后需要重新选文档，附件仍然在模组里。</p>
      <p>阅读记录按账号和模组保存在当前浏览器。更换浏览器、服务地址或清除站点数据后，需要重新选择文件。</p>
      {related('excerpts')}
    </>;

    case 'excerpts': return <>
      <h3>把一段原文放进地点笔记</h3>
      <ol>
        <li>在左侧打开地点详情，编辑“开场背景”等条目。将光标放在正文要插入的位置，检查编辑框下方的“摘录位置”。</li>
        <li>在右侧 PDF 或 Word 中选中文字，点“摘录至笔记”。核对插入的文字和末尾的出处。只粘贴从外部复制的文字不会自动建立这条关联。</li>
        <li>完成编辑后，点出处中的文件名或页码。应用会打开对应原文，定位并高亮摘录。即使上次读到了别处，也会优先跳到这段文字。</li>
      </ol>
      <h3>反过来找笔记</h3>
      <p>翻到摘录所在页，展开阅读器下方的“本页关联”。点一项可在左侧打开对应资料。比如同一页分别摘录到仓库和守卫的笔记，就能在这里来回查阅。没有关联的页面不会显示这个入口。</p>
      <h3>摘录按钮用不了？</h3>
      <p>先检查左侧是否正在编辑正文。切换条目后，重新点一下插入位置。若 PDF 只能选中整张扫描图，阅读器无法直接提取文字，可以截图后粘贴到笔记里。</p>
      <p>提示“未找到原文”时，保留笔记里的出处，按下面的步骤重新关联文件。</p>
      {related('documents')}
    </>;

    case 'paste': return <>
      <h3>处理从 PDF 复制的断行</h3>
      <p>在单栏或双栏的富文本正文里粘贴。看到“智能整理完成”后，先核对段落、列表和属性表。点提示展开“粘贴方式”，可以对刚粘贴的这一段重新处理。</p>
      <ol>
        <li><strong>智能整理</strong> 尝试把同一段里因版面宽度被拆开的句子接起来。</li>
        <li><strong>保留原格式</strong> 适合保留剪贴板里的排版。若复制来源只提供纯文字，可保留原来的断行。</li>
        <li><strong>纯文本</strong> 去掉来源样式，适合从网页复制。</li>
        <li><strong>合并全部断行</strong> 适合确认整段只有一句的情况。名单和逐行属性表建议保留分行。</li>
      </ol>
      <p>粘错了可点“恢复原始内容”，回到这次粘贴前的正文和选区。要保留文件出处，建议从双栏原文使用“摘录至笔记”。</p>
      <h3>从微信、浏览器或截图工具粘贴图片</h3>
      <p>复制图片本身，在笔记正文按 Ctrl + V。新图片会插入正文并添加至图片资源。点提示旁的“重命名”，输入便于搜索的名称，如“码头夜景”，按 Enter 或点“保存”。</p>
      <p>提示“已复用图片资源”表示库里已有相同内容。可到“设置 → 资源管理”查看。只粘出网址时，请在来源处选“复制图片”或直接截图。</p>
      {related('excerpts')}
    </>;

    case 'checks': return <>
      <h3>给当前模组选择规则</h3>
      <ol>
        <li>打开“设置 → 基本设置 → 规则库”，打开“启用检定识别”。</li>
        <li>“当前模组”可选“自动匹配已启用规则”，也可指定 COC 7 版、DND 5e 或已启用的自定义规则。只有空白模板的系统需要先导入识别规则。</li>
        <li>展开“本机规则包”，再展开规则名称，按需勾选分类。例如保留 DND 的“技能检定”和“豁免”，取消“优势与劣势”。同一系统同时只能启用一份识别规则。</li>
      </ol>
      <h3>在笔记预览中试一下</h3>
      <p>把下面与当前规则相符的一句放进正文，结束编辑后将鼠标移到检定或骰式上。</p>
      <p><strong>COC 7 版</strong> 进行一次困难侦查检定。另掷 <code>2d6+1</code>。</p>
      <p><strong>DND 5e</strong> 进行 DC14 的体质豁免。生命值为 <code>5d8+10</code>。</p>
      <p>检定、DC 和豁免只给出说明。明确写出的骰式会在悬停时显示一次结果，点击可以重掷。结果不会改写正文。</p>
      <h3>想少显示一些提示？</h3>
      <p>只关闭“检定高亮”会隐藏底色，仍可悬停。关闭“启用检定识别”会停用笔记检定提示。要单独关闭建卡识别，请取消对应规则下的“属性提取”。</p>
      {related('rules')}
    </>;

    case 'attributes': return <>
      <h3>先选中一份完整属性</h3>
      <p>在右栏选中名称和属性表，点“创建 NPC/怪物”。也可在左侧笔记选中属性，或粘贴后点“提取属性”。直接从原文创建时，无需先摘录。</p>
      <p>可将下面任意一例单独粘贴到正文尝试。第一例使用 COC 7 版，第二例使用 DND 5e。</p>
      <pre><code>{'守夜人\n力量 55 体质 (3d6)×5 敏捷 65\n意志 60 侦查 50%'}</code></pre>
      <pre><code>{'巡林员\n护甲等级 14 生命值 32 (5d8+10)\n力量 12 (+1) 敏捷 16 (+3) 体质 14 (+2)'}</code></pre>
      <h3>核对后再创建</h3>
      <ol>
        <li>若有多条候选，在顶部选择规则和条目，展开“查看原文”核对。两份资料混在一起时，可缩小选区，分别创建。</li>
        <li>选“新建 NPC”或“新建怪物”建立模组资料。需要一张可填写的角色卡时，选“快速建卡”，有多份兼容模板时再选择模板。</li>
        <li>检查名称、属性和技能。公式属性会先掷出具体值，比如 <code>(5d6)×5</code>。点该项骰式单独重掷，或直接编辑数值。遇到同名提示，确认会另建一条。</li>
        <li>确认创建。已有角色也能在角色详情点“快速建卡”，新卡会关联当前角色。缺少的字段使用模板默认值。</li>
      </ol>
      <h3>能摘录却没识别出来？</h3>
      <p>检查“规则库”中当前模组选用的系统、规则包开关和“属性提取”。至少选中两项不同的基础属性，属性与技能合计至少三项。尽量把字段名和数值一起选中，避开旁边的第二栏正文。单次选区请控制在 16,000 字符以内。</p>
      {related('cards')}
    </>;

    case 'rules': return <>
      <TemplateGuide key={id} topic={id} onOpen={onOpen} />
      <h3>手动修改示例 · 给 COC 增加一个习惯写法</h3>
      <ol>
        <li>在“设置 → 基本设置 → 规则库”展开“本机规则包”。点 COC 7 版右侧的“导出”，勾选“识别规则”，点“导出 JSON”。如果也要改建卡字段，一起勾选“角色卡模板”。</li>
        <li>用文本编辑器打开 <code>.rules.json</code>。把 <code>name</code> 改成“COC 调查组”，把 <code>revision</code> 改成自己的修订号，如 <code>"1.3"</code>。沿用 COC 时保留 <code>system</code> 的值 <code>coc7</code>。</li>
        <li>在 <code>recognition.terms.trait</code> 中把 <code>"侦查|侦察"</code> 改为 <code>"侦查|侦察|搜寻"</code>。竖线分隔同义写法，第一个词保留为标准名。同一词表内不要重复添加同一写法。</li>
        <li>另存为 UTF-8 JSON，点“导入规则包”。在“试一下识别效果”输入“困难搜寻检定”。确认出现提示，再点“导入并启用”。内置规则会保留，新副本启用后，同系统原有识别规则会停用。</li>
      </ol>
      <h3>从零添加一套识别规则</h3>
      <p>下面是一份可独立导入的示例。下载后导入，展开“寻迹示例”，会看到“野外技能”复选框。将当前模组切到“自动匹配已启用规则”或“寻迹示例”，试试“追踪检定”和“辨向检定”。</p>
      <a className="inline-flex items-center gap-1 text-sm" download="trail-demo.rules.json"
        onClick={event => {
          if (!isAndroidOffline) return;
          event.preventDefault();
          downloadBlob(new Blob([sampleRules], { type: 'application/json' }), 'trail-demo.rules.json');
        }}
        href={'data:application/json;charset=utf-8,' + encodeURIComponent(sampleRules)}><Download size={15} />下载示例规则包</a>
      <pre><code>{sampleRules}</code></pre>
      <p><code>id</code> 标识规则包，<code>system</code> 标识规则系统。给新系统取一个独立标识，使用英文字母、数字、短横线或下划线。<code>format</code> 和 <code>version</code> 请保持示例中的值。</p>
      <p><code>terms</code> 存词表。<code>patterns</code> 中的 <code>{'{skill}'}</code> 引用同名词表，也可使用内置的 <code>{'{number}'}</code> 或 <code>{'{dice}'}</code>。<code>hint</code> 决定悬停说明，引用的词表需要在匹配写法中出现。</p>
      <p>要增加开关，在 <code>categories</code> 数组里追加分类，给它独立的 <code>id</code>、显示名称、六位颜色值和匹配规则。<code>enabled</code> 设为 <code>false</code> 表示默认不勾选。想扩充已有分类，只需往它的 <code>rules</code> 里添加规则。</p>
      <h3>更新、撤回与换电脑</h3>
      <p>“仅导入”方便先保存后试用。导入相同标识和系统的自定义包时，可选“另存副本”或更新已有包。更新只替换勾选的部分。想退回内置规则，重新启用内置包，并检查当前模组的选择。</p>
      <p>规则包上限 256 KB。遇到导入错误，按提示检查字段路径、英文双引号、逗号、重复词和未定义的词表。规则保存在当前浏览器，换设备前请导出自定义包。</p>
      {related('cards')}
    </>;

    case 'cards': return <>
      <TemplateGuide key={id} topic={id} onOpen={onOpen} />
      <h3>手动修改独立系统的字段和计算</h3>
      <p>“模板 JSON”里只填写 <code>template</code> 内的对象。<code>groups</code> 放 1 至 12 个分组，每组 1 至 4 列、1 至 32 个字段。每个字段的 <code>key</code> 以英文字母开头，只含英文字母、数字和下划线，整张模板内不能重名。</p>
      <p><code>text</code> 用于文字，<code>number</code> 用于数字。<code>bindings</code> 和 <code>defaults</code> 只能引用这两类字段的 <code>extra.字段标识</code> 路径。例如星航的“反应”映射到 <code>extra.reflex</code>，把对应默认值从 2 改为 3，新卡的应变就变成 5。</p>
      <p><code>calculated</code> 字段自动显示计算结果，无需填写默认值或属性映射。<code>sum</code> 只引用数字录入项，例如 <code>["extra.reflex", "extra.senses"]</code>。需要时，可在求和后加上 <code>offset</code>，再除以 <code>divideBy</code>（至少为 1），最后向下取整。</p>
      <h3>手动修改示例 · 给 COC 角色卡增加“决心”</h3>
      <ol>
        <li>打开“设置 → 基本设置 → 规则库 → 本机规则包”，展开 COC 7 版，点“编辑模板”。填入新名称和版本。</li>
        <li>在模板 JSON 的 <code>groups</code> 数组里，给最后一个分组末尾加英文逗号，再追加下方整个对象。<code>columns</code> 可设为 1 到 4。每个字段的 <code>key</code> 需要唯一。</li>
      </ol>
      <pre><code>{sampleField}</code></pre>
      <ol start={3}>
        <li>在 <code>defaults</code> 里加入 <code>"extra.resolve": 3</code>，在 <code>bindings</code> 里加入 <code>"决心": "extra.resolve"</code>。每处与前一项用英文逗号隔开。数字字段用数字作为默认值，文本字段用带引号的字符串。</li>
        <li>点“保存模板”。回到“快速建卡”，选择这份模板。新卡的“意志资源”分组应有“决心”，未提取到数值时默认为 3。修改模板不会回写已有角色卡。</li>
      </ol>
      <h3>让新字段也能从原文提取</h3>
      <p>如果还希望识别“决心 5”，导出含识别规则的 COC 包。在 <code>attributes.fields</code> 数组末尾追加 <code>"决心|RES"</code>，再导入并启用。属性标准名要和模板 <code>bindings</code> 的“决心”一致。<code>attributes.skillTerms</code> 则指向 <code>recognition.terms</code> 中用于提取技能的词表。</p>
      <p>用“力量 55 敏捷 60 决心 5”试一次提取，建卡时选择刚才的模板，核对“决心”是否为 5。单独导入模板时，系统不会自动改动正在使用的识别词表。</p>
      <h3>导出已填好的角色卡</h3>
      <ol>
        <li>在“角色卡”中选择一张卡，点“导出卡片”。使用自定义模板时，建议勾选“附带当前模板”，再导出 <code>.card.json</code>。</li>
        <li>接收方在“角色卡”中点“导入卡片”，确认名称后点“新建角色卡”。导入会创建新卡。若提示缺少模板，请先导入对应版本的规则包，或请发送方重新导出并附带模板。</li>
      </ol>
      <p className="manual-notice">卡片会带上属性、技能、背景和备注。分享前检查是否含有剧透。头像、文档链接、模组关联及成员权限不会随卡导出。</p>
      {related('rules')}
    </>;

    case 'documents': return <>
      <h3>完整迁移模组</h3>
      <p>在“设置 → 备份与导入”点“导出当前模组”，或者从主页“工具与备份”导出所有模组。确认图片选项后，再检查“附带原文”。可以勾选全部文档，也可以只选需要的文件。导出前核对份数和大小。</p>
      <h3>只分享几条笔记</h3>
      <p>在“备团包”点“选择内容并导出”，先选角色、地点等资料，再从“附带引用的原文”中选文件。只列出所选资料用到的原文。网络较慢或对方已有文件时，可以不附带原文，摘录和出处仍会保留。</p>
      <p className="manual-notice">勾选文件后，对方可以阅读整份文档，包括没有摘录的章节。分享给玩家前请检查剧透和分享范围。</p>
      <h3>导入后检查关联</h3>
      <ol>
        <li>用“导入助手”打开导出包，核对预览后导入。打开有摘录的笔记，点出处，确认能跳回对应页面。</li>
        <li>若出现“未找到原文”，先在右侧选择已有的同版本文件。若列表中没有，点“上传原文”，上传完成后选择对应文件。</li>
        <li>确认文件版本后点“重新关联”。这会更新本模组中引用这份原文的全部笔记。再检查几条不同页面的出处，避免因版本不同而错位。</li>
      </ol>
      <p>本机的阅读位置和规则库不会随原文一起迁移。需要自定义识别或建卡模板时，另行导出规则包。</p>
      {related('excerpts')}
    </>;
  }
}
