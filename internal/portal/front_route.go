package portal

import (
	"regexp"
	"strings"
)

// The portal decides the whole message before calling any upstream.
type frontRoute string

const (
	frontLLM      frontRoute = "llm"
	frontChat     frontRoute = "pybot-chat"
	frontFAQ      frontRoute = "pybot-faq"
	frontFollowUp frontRoute = "follow-up"
)

type frontDecision struct {
	Route    frontRoute
	Reason   string
	Question string
	Model    string
	Rounds   int
	Thinking bool
}

var (
	frontLaughter         = regexp.MustCompile(`(?i)^(?:哈+|嘿+|嘻+|呵+|笑死(?:我了|了)?|lol+|lmao|rofl|hhhh+)$`)
	frontEmotion          = regexp.MustCompile(`(?i)^(?:好无聊|无聊|无聊死了|好累|累死了|好烦|烦死了|好开心|开心|心情不好|心情不太好|睡不着|好饿|(?:i(?:'m| am) (?:bored|tired|happy|sad)|so bored|bored))$`)
	frontAcknowledge      = regexp.MustCompile(`(?i)^(?:行|好|可以|成|对|對|嗯|哦|噢|啊|赞|贊|牛|绝|絕|没问题|沒問題|ok|okay|sure|alright|all right|yep|yeah|yup|nice|cool|great|awesome|wow)(?:[啊呀啦呢哦噢嘛吧]+)?$`)
	frontDiscourse        = regexp.MustCompile(`(?i)^(?:另外|还有个|還有個|顺便|順便|对了|對了|换个话题|換個話題|再说一个|再說一個|另外问|另外問|by the way|btw|another question)$`)
	frontVague            = regexp.MustCompile(`(?i)^(?:(?:随便|隨便|随意)?(?:说|說|讲|講|聊|来|來)(?:点|點|些|一些|一点)(?:什么|什麼|啥|有意思的|好玩的|有趣的|别的|別的|东西|東西)?(?:吧|吗|嗎|呢)?|(?:有什么|有什麼)(?:有意思|好玩|有趣)的(?:东西|東西|事|内容|內容)?(?:吗|嗎)?|(?:推荐|推薦)(?:点|點|些)?(?:什么|什麼|啥)(?:吧|吗|嗎)?|(?:随便|隨便)聊聊|(?:say|tell me) something(?: interesting| fun)?|anything interesting|what(?:'s| is) interesting)$`)
	frontBareFollowUp     = regexp.MustCompile(`(?i)^(?:为什么|為什麼|为何|為何|怎么了|怎麼了|然后呢|然後呢|接着呢|接著呢|真的吗|真的假的|后来呢|後來呢|继续|繼續|再说|再說|so|why|then|and then|really|seriously|what next|go on|continue)$`)
	frontTopicChange      = regexp.MustCompile(`(?i)另外|还有个|還有個|顺便|順便|对了|對了|换个话题|換個話題|再说一个|再說一個|另外问|另外問|by the way|\bbtw\b|another question`)
	frontVerify           = regexp.MustCompile(`(?i)20\d{2}\s*年|\b(?:19|20)\d{2}\b|今天|今日|现在|現在|目前|当前|當前|此刻|今晚|刚刚|剛剛|最新|最近|近期|在线|在線|离线|離線|还能进|還能進|能进吗|能進嗎|能进|能用|打不开|打不開|状态|狀態|宕机|宕機|挂了|掛了|\b(?:latest|newest|current|recent|today|now|offline|online|status)\b|我的账号|我的帳號|我的绑定|我的綁定|我绑|我綁|绑不上|綁不上|绑定失败|账号状态|区别|區別|对比|對比|比较|比較|差异|差異|相比|\b(?:vs|versus|compare|comparison|differences?)\b|为什么|為什麼|为何|為何|原因|\bwhy\b|报错|報錯|错误|錯誤|失败|失敗|异常|異常|故障|排查|日志|日誌|\bbug\b|\b[1-5]\d{2}\b|穷举|窮舉|列出全部|所有条目|所有條目|全部资料|全部資料|全部条目|依据|依據|举证|舉證|来源|來源|出处|出處|等于几|等於幾|等于多少|算一下|计算|計算|\d+\s*[+\-*/×÷]\s*\d+|不支持|不支援`)
	frontDangling         = regexp.MustCompile(`(?i)^(?:这个|這個|那个|那個|它|他|她|上面|刚才|剛才|之前|这样|這樣|那样|那樣)`)
	frontSiteIntent       = regexp.MustCompile(`(?i)官网|官網|官方网站|官方網站|官方站|门户地址|門戶地址|主页|主頁|首页|首頁|网站|網站|站点|站點|\b(?:website|web site|home ?page|site url|official site)\b`)
	frontAddressIntent    = regexp.MustCompile(`(?i)在哪|在哪里|在哪裡|哪里|哪裡|地址|链接|連結|网址|網址|\bwhere\b|\burls?\b|\blinks?\b|\baddress(?:es)?\b`)
	frontDefinitionIntent = regexp.MustCompile(`(?i)是什么|是什麼|干什么|幹什麼|做什么|做什麼|介绍|介紹|定义|定義|\bwhat(?:'s| is| are)\b|\bwho is\b`)
	frontProcedureIntent  = regexp.MustCompile(`(?i)^(?:怎么|怎麼|如何|怎样|怎樣|请问怎么|請問怎麼)|\bhow (?:do|can|to|should)\b`)
	frontKnownSubject     = regexp.MustCompile(`(?i)门户|門戶|portal|samuelcheston|经典版|經典版|classic|pybot|vicar|silo40|hrpauth|armorial|mc-contract|ha-contract|cupbearer|avalon|cascade|matchcore|samuelclient|wiki|文档|文檔|健康检查|健康檢查|health|面板`)
	frontProjectSubject   = regexp.MustCompile(`(?i)\b(?:vicar|silo40|hrpauth|armorial|mc-contract|ha-contract|cupbearer|avalon|cascade|samuelclient|matchcore)\b`)
	frontProcedureTopic   = regexp.MustCompile(`(?i)绑定|綁定|解绑|解綁|账号|帳號|皮肤|皮膚|喊话|喊話|私聊|悄悄话|悄悄話|提问|提問|@vicar|启动|啟動|部署|配置|设置|設置|faq|面板|安装|安裝|打开|打開|继续|繼續`)
	frontClauses          = regexp.MustCompile(`[,，、.!！。?？;；\n]+`)
	frontRoundClauses     = regexp.MustCompile(`[。！？；;!?\n]+[ \t]*|(?i)\s+(?:and then|and also|then)\s+`)
)

func frontText(question string) string {
	return strings.TrimSpace(smallTalkText(question))
}

func frontSplit(text string) (clauses, social, task, follow []string) {
	for _, clause := range frontClauses.Split(text, -1) {
		clause = strings.Join(strings.Fields(clause), " ")
		if clause == "" {
			continue
		}
		clauses = append(clauses, clause)
		switch {
		case frontBareFollowUp.MatchString(clause):
			follow = append(follow, clause)
		case frontSocialClause(clause), frontDiscourse.MatchString(clause):
			social = append(social, clause)
		default:
			task = append(task, clause)
		}
	}
	return clauses, social, task, follow
}

// frontTaskText keeps the original wording and punctuation of every task
// clause and drops only standalone greetings, acknowledgements and markers.
func frontTaskText(text string) string {
	var parts []string
	at := 0
	for _, index := range frontClauses.FindAllStringIndex(text, -1) {
		if part := frontTaskClause(text[at:index[0]]); part != "" {
			parts = append(parts, strings.TrimSpace(text[at:index[1]]))
		}
		at = index[1]
	}
	if part := frontTaskClause(text[at:]); part != "" {
		parts = append(parts, strings.TrimSpace(text[at:]))
	}
	return strings.Join(parts, " ")
}

func frontTaskClause(clause string) string {
	clause = strings.Join(strings.Fields(clause), " ")
	if clause == "" || frontBareFollowUp.MatchString(clause) || frontDiscourse.MatchString(clause) || frontSocialClause(clause) {
		return ""
	}
	return clause
}

func frontSocialClause(clause string) bool {
	switch {
	case smallTalkGreeting.MatchString(clause), smallTalkPleasantry.MatchString(clause),
		smallTalkInvitation.MatchString(clause), frontLaughter.MatchString(clause), frontEmotion.MatchString(clause):
		return true
	case smallTalkName.MatchString(clause) && !smallTalkNameQuestion.MatchString(clause):
		return true
	case smallTalkFollowUp.MatchString(clause), frontAcknowledge.MatchString(clause):
		return true
	}
	return false
}

// frontClassify applies the ordered rules without any conversation context.
func (s *server) frontClassify(text string, thinking bool) (frontRoute, string) {
	_, social, task, follow := frontSplit(text)
	switch {
	case len(task) > 1:
		return frontLLM, "multi-question"
	case len(task) == 1 && frontVerify.MatchString(task[0]):
		return frontLLM, "needs-verification"
	case len(task) == 1 && frontVague.MatchString(task[0]):
		if thinking {
			return frontLLM, "borderline-thinking"
		}
		return frontChat, "borderline-chat"
	case len(task) > 0 && len(follow) > 0:
		return frontLLM, "follow-up-with-task"
	case len(task) == 0 && len(follow) > 0:
		return frontFollowUp, "follow-up"
	case len(task) == 0 && len(social) > 0:
		return frontChat, "small-talk"
	case len(task) == 0:
		return frontLLM, "default"
	}
	if s.frontFAQCandidate(task[0]) {
		return frontFAQ, "faq-candidate"
	}
	return frontLLM, "default"
}

func (s *server) frontFAQCandidate(task string) bool {
	if frontDangling.MatchString(task) && !frontKnownSubject.MatchString(task) && len(s.projects.named(task)) == 0 {
		return false
	}
	site, address := frontSiteIntent.MatchString(task), frontAddressIntent.MatchString(task)
	definition, procedure := frontDefinitionIntent.MatchString(task), frontProcedureIntent.MatchString(task)
	intents := 0
	for _, matched := range []bool{site || address, definition, procedure} {
		if matched {
			intents++
		}
	}
	if intents != 1 {
		return false
	}
	project := frontProjectSubject.MatchString(task) || len(s.projects.named(task)) > 0
	switch {
	case site:
		// A named project must never be answered with the portal entry.
		return !project
	case address:
		return true
	case definition:
		return project || frontKnownSubject.MatchString(task)
	case procedure:
		return frontProcedureTopic.MatchString(task)
	}
	return false
}

func frontRoundCount(text string) int {
	count, at := 0, 0
	for _, boundary := range frontRoundClauses.FindAllStringIndex(text, -1) {
		if part := strings.TrimSpace(text[at:boundary[0]]); part != "" && strings.Trim(part, "!?！？。") != "" {
			count++
		}
		at = boundary[1]
	}
	if part := strings.TrimSpace(text[at:]); part != "" && strings.Trim(part, "!?！？。") != "" {
		count++
	}
	return count
}

func pyBotTier(route frontRoute, text string, thinking bool) (string, int) {
	if !thinking {
		return "pybot", 1
	}
	if route == frontFAQ {
		return "pybot-thinking", 3
	}
	// The original request plus at most two attempts fits the three-round tier.
	if frontRoundCount(text) >= 3 {
		return "pybot-deep-thinking", 8
	}
	return "pybot-thinking", 3
}

func frontPreviousQuestion(messages []message) (string, bool) {
	last := len(messages) - 1
	if last < 2 {
		return "", false
	}
	user, assistant := messages[last-2], messages[last-1]
	if user.Role != "user" || assistant.Role != "assistant" {
		return "", false
	}
	text := strings.TrimSpace(user.Parts[0].Text)
	return text, text != ""
}

// visitorPyBotRounds 是访客在作答模型下拉里显式选择的 PyBot 档位及对应轮次预算。
var visitorPyBotModels = []string{"pybot", "pybot-thinking", "pybot-deep-thinking"}
var visitorPyBotRounds = map[string]int{"pybot": 1, "pybot-thinking": 3, "pybot-deep-thinking": 8}

// forcedPyBotDecision 把显式选中的 PyBot 档位转成前置分流决策，跳过规则分类。
func forcedPyBotDecision(question, effort, model string) (frontDecision, bool) {
	rounds, ok := visitorPyBotRounds[model]
	if !ok {
		return frontDecision{}, false
	}
	text := frontText(question)
	return frontDecision{Question: text, Thinking: effort == "high", Route: frontChat, Reason: "pybot-model-requested", Model: model, Rounds: rounds}, true
}

func (s *server) decideFrontRoute(messages []message, question, effort string, explicit bool) frontDecision {
	thinking := effort == "high"
	text := frontText(question)
	decision := frontDecision{Question: text, Thinking: thinking, Route: frontLLM, Reason: "default"}
	if explicit {
		decision.Route, decision.Reason = frontChat, "pybot-requested"
		decision.Model, decision.Rounds = pyBotTier(frontChat, text, thinking)
		return decision
	}

	route, reason := s.frontClassify(text, thinking)
	if route == frontFollowUp {
		previous, ok := frontPreviousQuestion(messages)
		if !ok || frontTopicChange.MatchString(text) {
			route, reason = frontChat, "follow-up-chat"
		} else if prior, _ := s.frontClassify(frontText(previous), false); prior == frontChat {
			route, reason = frontChat, "follow-up-chat"
		} else {
			route, reason = frontLLM, "follow-up-context"
		}
	}
	if route == frontFAQ {
		decision.Question = frontTaskText(text)
	}
	decision.Route, decision.Reason = route, reason
	if route == frontChat || route == frontFAQ {
		decision.Model, decision.Rounds = pyBotTier(route, text, thinking)
	}
	return decision
}
