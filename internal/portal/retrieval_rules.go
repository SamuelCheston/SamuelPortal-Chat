package portal

import "regexp"

var frontendComponentQuery = regexp.MustCompile(`(?i)前端|桌面端|桌面客户端|客户端|界面|webui|web ui|front[- ]?end|desktop|client|launcher|启动器`)
var frontendTechQuery = regexp.MustCompile(`(?i)技术|用什么|什么技术|框架|语言|栈|实现|写的|built|stack|tech|有没有|支持|提供`)
var identityQuery = regexp.MustCompile(`(?i)独立开发者|独立开发|个人开发者|团队|你是谁|你(?:本人|自己)|作者身份|自我介绍|\babout you\b|\bwho are you\b|\bare you (?:an? )?(?:independent|solo)\b|\b(?:solo developer|team)\b`)
var contactQuery = regexp.MustCompile(`(?i)联系|联络|合作|外包|接单|招聘|邮箱|邮件|微信|qq|\bcontact\b|\bemail\b|\bhire\b|\bcollaborat|\bfreelance\b`)
var licenseQuery = regexp.MustCompile(`(?i)开源|许可证|许可协议|授权|商用|版权|\blicen[cs]e\b|open[- ]?source|\bcommercial (?:use|license|licence)\b`)
var mobileAppQuery = regexp.MustCompile(`(?i)\bios\b|\bandroid\b|原生\s*(?:app|应用|移动|客户端)|native\s*(?:app|application)|app store|google play|移动端|手机\s*(?:app|应用|客户端)`)
var ambiguousQuery = regexp.MustCompile(`(?i)^(?:它|他们|她们|这个|那个|其|另一个)|另一个比|这俩|那两个`)
var startHereQuery = regexp.MustCompile(`(?i)where (?:should|do|can) i start|what should i start with|which projects? should i (?:start|look at)|start(?:ing)? point|getting started|入门|从哪(?:里)?(?:开始|看|入手)|先看什么|推荐.{0,8}(?:项目|作品)|起步`)
var stackQuery = regexp.MustCompile(`(?i)技术栈|技术选型|用什么(?:写|做|开发|实现|搭建|语言|框架)|用的(?:什么|哪些)(?:语言|框架|库|技术)|依赖|第三方(?:库|依赖)|框架|tech(?:nology)? stack|what (?:language|framework|stack|dependencies|libraries)|built (?:with|on)|written in|which (?:language|framework|library|dependencies)`)
var strongStackQuery = regexp.MustCompile(`(?i)技术栈|技术选型|用什么(?:写|做|开发|实现|搭建)|tech(?:nology)? stack|built (?:with|on)|written in`)

var queryMappings = []struct {
	id      string
	pattern *regexp.Regexp
	terms   string
}{
	{"frontend", regexp.MustCompile(`前端|界面|前端界面`), "frontend interface ui web"},
	{"backend", regexp.MustCompile(`后端|服务端`), "backend server service"},
	{"desktop", regexp.MustCompile(`桌面端|桌面客户端|桌面版|桌面`), "desktop client"},
	{"client", regexp.MustCompile(`客户端|启动器`), "client client-side launcher"},
	{"webui", regexp.MustCompile(`(?i)webui|web ui`), "webui web ui browser"},
	{"cli", regexp.MustCompile(`(?i)命令行|终端界面|tui|cli`), "command line cli tui terminal"},
	{"technology-stack", regexp.MustCompile(`技术栈|技术选型|技术架构|(?:什么|哪些)技术|用的(?:什么|哪些)(?:技术|语言|框架|库|依赖)|用什么(?:写|做|开发|实现|搭建)|(?:什么|哪些)(?:语言|框架|库)|依赖|第三方(?:库|依赖)|框架|构建工具`), "technology stack dependencies frameworks languages build tools"},
	{"deployment", regexp.MustCompile(`部署|发布|上线|回滚|制品|运维|持续集成|持续交付|ci\/cd|构建流水线`), "deployment release rollback artifacts operations ci cd pipeline"},
	{"rename", regexp.MustCompile(`改名|更名|重命名|旧名|原名|前身|品牌|沿革|改名历史|历史`), "rename rebrand former name history timeline"},
	{"skin-station", regexp.MustCompile(`皮肤站|皮肤|纹理|披风|材质`), "minecraft skin station texture upload profile"},
	{"authentication", regexp.MustCompile(`认证|鉴权|登录|登陆|账号|帐户|账户|令牌|oauth|单点登录|会话`), "authentication account oauth token session login"},
	{"ecosystem", regexp.MustCompile(`生态|组合|配合|协作|关系|全景|架构图|怎么连`), "ecosystem architecture overview components relationships"},
	{"tooling", regexp.MustCompile(`工具|组件|服务|中间件`), "tools components services middleware"},
	{"freshness", regexp.MustCompile(`最新|近期|现在|目前|实时|当前`), "latest current recent release"},
	{"portal", regexp.MustCompile(`门户|网站|本站|这个站|作品集|项目清单|作品列表|作品总览`), "portal projects portfolio site overview"},
	{"simulation", regexp.MustCompile(`游戏|模拟|引擎|题材|剧本|结局|剧情`), "simulation game engine scenario story endings"},
	{"matchmaking", regexp.MustCompile(`匹配|排位|评级|房间|路由|竞技|对局`), "matchmaking rating room routing arena match"},
	{"documentation", regexp.MustCompile(`(?i)文档|资料|知识库|百科|wiki`), "documentation wiki knowledge base reference"},
}
