# Quoridor Stockfish-Style Engine & Analyzer

브라우저에서 별도의 백엔드 서버 없이 실행되는 **쿼리도(Quoridor) 7수(7-Ply) 이상 탐색 엔진 및 대국 정밀 분석기**입니다. GitHub 저장소에 업로드한 뒤 **GitHub Pages**를 활성화하면 즉시 웹 서비스로 배포할 수 있습니다.

## 주요 기능

1. **최소 7수(7-Ply) ~ 9수(9-Ply) 탐색 엔진 (`js/worker.js`)**
   - **Web Worker 비동기 연산:** 무거운 트리 탐색을 백그라운드 스레드에서 수행하여 UI 멈춤 현상을 방지합니다.
   - **알파-베타 가지치기 + PVS + LMR + 반복 깊이 심화(Iterative Deepening)** 적용
   - **64비트 Zobrist 치환표(Transposition Table)** 및 **정적 배열 기반 고속 BFS**로 탐색 속도를 극대화했습니다.
2. **실시간 형세 점수 & 승률 게이지**
   - 양 플레이어의 최단 거리 차이, 선공 템포, 남은 벽의 전략적 가치, 기동성을 종합해 형세 점수를 계산하고 로지스틱 함수로 실시간 승률(%)을 표시합니다.
3. **대국 정밀 복기 및 수 품질 분류**
   - 전체 대국 분석 시 매 턴 엔진 최선수의 승률과 실제 둔 수의 승률 손실($\Delta W$)을 비교해 자동 분류합니다.
   - **최고의 수 (★)** / **좋은 수 (!)** / **괜찮은 수 (?!)** / **실수 (?)** / **블런더 (??)**
   - 클릭 가능한 SVG 승률 추이 그래프 및 기보 내보내기/불러오기 지원

## 프로젝트 구조

```text
quoridor-stockfish-web/
├── index.html      # 메인 UI (9x9 보드, 실시간 승률 바, 복기 패널)
├── style.css       # 다크 테마 및 보드/벽 인터랙션 스타일
├── js/
│   ├── main.js     # 보드 렌더링, 벽 배치 미리보기, 복기 차트 컨트롤러
│   └── worker.js   # 7+ Ply 알파-베타 + Zobrist 해시 + 고속 BFS 탐색 엔진
└── README.md       # 프로젝트 안내 및 배포 가이드
```

## GitHub Pages 배포 방법

1. GitHub에서 새 저장소(Repository)를 생성합니다.
2. 압축을 푼 파일들(`index.html`, `style.css`, `js/`, `README.md`)을 저장소 루트에 업로드(Push)합니다.
3. 저장소의 **Settings → Pages** 메뉴로 이동합니다.
4. **Source**를 `Deploy from a branch`로 선택하고, Branch를 `main` / `/ (root)`로 지정한 뒤 **Save**를 클릭합니다.
5. 약 1분 후 생성되는 `https://<사용자아이디>.github.io/<저장소이름>/` 주소로 접속해 바로 플레이 및 분석할 수 있습니다.

> **로컬 PC에서 테스트할 때:** 브라우저 보안 정책(CORS)상 `file://` 경로로 HTML을 직접 열면 `Web Worker` 실행이 차단될 수 있습니다. VS Code의 **Live Server** 확장 프로그램이나 `python -m http.server 8000`으로 실행해 주세요.
