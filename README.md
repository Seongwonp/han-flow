# Han-Flow

<p align="center">
  <img src="build/icon.png" width="104" alt="Han-Flow 앱 아이콘" />
</p>

<p align="center">
  Windows와 macOS에서 HWP·HWPX 문서를 열고, 지원되는 내용을 안전하게 수정하는 데스크톱 앱
</p>

> **핵심:** `.hwp` 원본은 그대로 두고, 편집할 때는 HWPX로 변환해 `.hwpx`로 저장합니다. HWPX 편집도 아직 제한적이며, 모든 문서 구조를 고칠 수 있는 범용 한글 워드프로세서는 아닙니다.

## 어떻게 사용하나요?

```mermaid
flowchart LR
    HWP["기존 .hwp"] --> OPEN["열어 보기"]
    OPEN --> CONVERT["HWPX로 변환"]
    CONVERT --> EDIT["지원 범위 편집"]
    HWPX["기존 .hwpx"] --> EDIT
    EDIT --> SAVE["다른 이름으로 .hwpx 저장"]
    HWP --> KEEP["원본 .hwp 보존"]
```

| 문서 | 할 수 있는 일 | 저장 결과 |
| --- | --- | --- |
| `.hwp` | 열어 보기, PDF로 내보내기, HWPX로 변환해 제한적으로 편집 | `.hwpx` |
| `.hwpx` | 열어 보기, 지원되는 글·문단·일부 표 편집, PDF로 내보내기 | `.hwpx` |

편집 중인 원본 파일은 덮어쓰지 않습니다. 변환·저장 과정에서 문제가 감지되면 편집을 막거나 결과를 알립니다.

## 지금 가능한 편집

- 일반 문단과 지원되는 표 셀의 글 입력·삭제
- 글자·문단 모양 변경과 실행 취소·다시 실행
- 일부 표의 행·열 추가·삭제와 제한된 셀 병합·분할
- 편집 중 앱이 종료된 경우 복구 기록 한도 내에서 작업 복구

복잡한 병합 표, 개체가 포함된 문단 등은 편집이 제한될 수 있습니다. 한/글과 페이지 모양이 완전히 같다고 보장하지 않으며, `.hwp` 형식으로 저장하는 기능도 없습니다.

## 현재 상태

Han-Flow는 개발·검증 중이며, **일반 사용자용 서명 설치본은 아직 배포하지 않습니다.** Windows 자동 검증은 진행하고 있지만, Windows 한/글 왕복 확인과 현재 버전의 macOS 실기·한글 입력기 검증은 완료되지 않았습니다. Linux 빌드는 CI 검증용이며 배포 대상이 아닙니다. macOS 검증은 실제 Mac을 확보한 뒤 진행할 예정입니다.

## 더 알아보기

- [제품 방향과 장기 계획](docs/long_term_plan_beyond_rhwp.md)
- [실제 문서 측정 결과](docs/rhwp_baseline_2026-12.md)
- [알려진 제한](docs/known_limitations.md) · [기술 개요와 검증 결과](docs/project_status.md)
- [편집·저장 설계](docs/v3_editing_strategy.md)
- [Windows 한/글 재열기 확인표](docs/v3_windows_round_trip_matrix.md)
- [라이선스](LICENSE) · [외부 구성 요소 고지](THIRD_PARTY_NOTICES.md)

본 제품은 한글과컴퓨터의 한/글 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.

<details>
  <summary>개발자: 로컬 실행과 기본 검사</summary>

Node.js 22와 npm 10이 필요합니다.

```bash
npm ci
npm run dev
```

```bash
npm test -- --runInBand
npm run typecheck
npm run test:probe
```

개발 환경과 전체 검증 절차는 [개발 인계 문서](docs/handoff.md)를 참고하세요.
</details>
