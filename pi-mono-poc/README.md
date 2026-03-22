# pi-mono POC — Windows 11

pi-mono(`https://github.com/badlogic/pi-mono`) 아키텍처를 기반으로 OpenAI API를 사용하는 POC 구현체입니다.

## 아키텍처 대응표

| pi-mono 패키지 | 이 POC 파일 | 역할 |
|---|---|---|
| `packages/ai/src/types.ts` | `src/types.ts` | 메시지/도구/이벤트 타입 |
| `packages/ai/src/providers/openai-completions.ts` | `src/ai.ts` | OpenAI 스트리밍 provider |
| `packages/agent/src/agent-loop.ts` | `src/agent.ts` | 에이전트 루프 (tool calling) |
| `packages/agent/src/agent.ts` | `src/agent.ts` | Agent 편의 래퍼 |
| `packages/coding-agent/src/core/tools/` | `src/tools/` | 예제 도구들 |

## 설치 및 실행

### 요구사항
- Node.js 20+ (https://nodejs.org)
- OpenAI API Key

### Windows 11 설치

```powershell
cd pi-mono-poc
npm install
```

### API 키 설정

**PowerShell:**
```powershell
$env:OPENAI_API_KEY = "sk-..."
```

**CMD:**
```cmd
set OPENAI_API_KEY=sk-...
```

**또는 `.env` 파일 사용:**
```
# .env 파일 생성 (.env.example 복사)
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o-mini
```

### 실행

```powershell
# 단일 데모 실행
npx tsx src/demo.ts

# 대화형 채팅 모드
npx tsx src/demo.ts chat
```

## 내장 도구

| 도구 | 설명 |
|---|---|
| `calculator` | 수식 계산 (`(3 + 5) * 2` 등) |
| `get_datetime` | 현재 날짜/시간 (타임존 지원) |
| `read_file` | 파일 읽기 (현재 디렉토리 제한) |
| `list_files` | 디렉토리 목록 조회 |

## 커스텀 도구 추가

```typescript
import type { AgentTool } from "./types.js";

const myTool: AgentTool = {
  name: "my_tool",
  label: "My Tool",
  description: "What this tool does",
  parameters: {
    type: "object",
    properties: {
      input: { type: "string", description: "Input value" },
    },
    required: ["input"],
  },
  execute: async (toolCallId, params, signal) => {
    const result = doSomething(params.input as string);
    return { content: [{ type: "text", text: result }] };
  },
};
```

## 코어 API

```typescript
import { run, agentLoop } from "./agent.js";
import type { AgentLoopConfig } from "./types.js";

const config: AgentLoopConfig = {
  apiKey: process.env.OPENAI_API_KEY!,
  model: "gpt-4o-mini",
  systemPrompt: "You are a helpful assistant.",
  tools: [myTool],
};

// 방법 1: 간편 실행 (stdout에 스트리밍 출력)
const finalText = await run("질문을 입력하세요", config);

// 방법 2: 이벤트 스트림으로 세밀하게 제어
for await (const event of agentLoop("질문", config)) {
  if (event.type === "message_update" && event.event.type === "text_delta") {
    process.stdout.write(event.event.delta); // 토큰 단위 스트리밍
  }
  if (event.type === "tool_execution_start") {
    console.log(`도구 실행: ${event.toolName}`);
  }
  if (event.type === "agent_end") {
    console.log("완료!");
  }
}
```
