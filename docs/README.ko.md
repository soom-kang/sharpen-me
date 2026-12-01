![sharpen-me](assets/sharpen-me-title.png)

# sharpen-me

Codex와 Claude Code에서 요청을 구체화하고, 변경을 검토하고, 코드와 문서를 다듬는 8개 스킬입니다.

[![Verify](https://github.com/soom-kang/sharpen-me/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/soom-kang/sharpen-me/actions/workflows/verify.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../LICENSE)

[English](../README.md) · [사용법](usage.ko.md) · [GitHub Releases](https://github.com/soom-kang/sharpen-me/releases)

첫 정식 릴리스 **v1.0.0**부터 `sharpen-review`와 `sharpen-cold-review`에 특정 지적 사항의 재검토를 요청할 수 있습니다. 두 스킬은 항목별로 해결 여부와 근거 부족 여부를 보고합니다. 평가 도구는 pilot 시작 전에 예산을 확인하고, 실행 중 접근한 스킬을 요약에 기록합니다. [릴리스 노트](https://github.com/soom-kang/sharpen-me/releases/tag/v1.0.0)

## 전역 설치

Node.js 24.20.0 이상과 Git을 준비한 뒤 터미널에서 실행하세요.

```bash
npx skills add soom-kang/sharpen-me \
  --global --skill '*' --agent codex claude-code
```

이 명령은 기본 브랜치(`main`)의 스킬 8개를 전역에 설치합니다. 베타 태그로 설치한 경우에는 로컬 수정본을 보관한 뒤 같은 명령을 한 번 실행하세요. 이후에는 버전을 지정하지 않고 업데이트할 수 있습니다.

[사용법](usage.ko.md)에서 스킬 선택, 호출 예시, 업데이트와 제거 방법을 확인하세요.

## 평가 범위

v1.0.0의 리뷰 지침은 아직 모델 평가를 마치지 않았습니다. beta.2의 선별 평가는 후보 24개 슬롯이 모두 PASS였고, 다른 소스를 대상으로 한 beta.7 평가는 21 PASS와 11 UNCLEAR였습니다. 전체 576회 평가 게이트는 미통과 상태입니다.

[평가 근거와 한계](evaluation.md) · [설계](design.md) · [유지보수](maintenance.md) (영문) · [QA 보고서 (2026-10-12)](qa-2026-10-12.md)

MIT. [라이선스](../LICENSE).
