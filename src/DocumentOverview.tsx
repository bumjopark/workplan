import { effortTotals, formatMM, type DocumentData } from './projectDocuments';

export function DocumentOverview({ data }: { data: DocumentData }) {
  if (data.kind === 'effort') {
    const total = effortTotals(data);
    return (
      <>
        <div className="planning-metrics" aria-label="공수계획 요약">
          <div>
            <span>입력된 계획 공수</span>
            <strong>
              {total.invalid ? (
                '입력 확인'
              ) : (
                <>
                  {formatMM(total.milli)} <small>M/M</small>
                </>
              )}
            </strong>
            <small>
              {total.invalid
                ? `공수 ${total.invalid}칸의 값이 올바르지 않아 합계를 표시할 수 없어요`
                : total.missing
                  ? `미정 ${total.missing}칸을 제외한 합계`
                  : `${data.months.length}개월 · ${data.rows.length}개 항목`}
            </small>
          </div>
          <div>
            <span>기준 시간으로 환산</span>
            <strong>
              {total.invalid ? (
                '입력 확인'
              ) : (
                <>
                  {total.hours.toLocaleString('ko-KR', { maximumFractionDigits: 2 })} <small>시간</small>
                </>
              )}
            </strong>
            <small>실제 수행 시간이나 청구 금액이 아니에요</small>
          </div>
          <div>
            <span>이 문서의 환산 기준</span>
            <strong>
              {data.hoursPerMonth} <small>시간 / M/M</small>
            </strong>
            <small>저장 당시 문서의 환산 기준이에요</small>
          </div>
        </div>
        <details className="planning-help">
          <summary>M/M과 이 표는 어떻게 읽나요?</summary>
          <p>
            M/M(인월)은 한 사람의 한 달 분량으로 환산한 작업량이에요. 이 문서에서는 1 M/M을 {data.hoursPerMonth}시간으로
            정했으므로 0.5 M/M은 {data.hoursPerMonth / 2}시간이에요. 160시간은 모아의 초기값이며 모든 회사에 통용되는
            기준은 아니에요.
          </p>
          <p>
            빈칸은 아직 미정, 0은 투입 계획 없음이에요. 월 합계 2 M/M은 한 달 기준의 작업량이에요. 이전 문서는 저장 당시
            값을 보관합니다. 현재 배정의 월별 공수는 인력·공수 탭에서 확인하세요.
          </p>
        </details>
      </>
    );
  }
  const groups = new Set(data.rows.map(row => row.parentId));
  const leaves = data.rows.filter(row => !groups.has(row.id));
  return (
    <>
      <div className="planning-metrics" aria-label="WBS 작성 현황">
        <div>
          <span>최하위 항목</span>
          <strong>
            {leaves.length} <small>개</small>
          </strong>
          <small>상위 묶음과 중복 합산하지 않아요</small>
        </div>
        <div>
          <span>산출물 작성</span>
          <strong>
            {leaves.filter(row => row.deliverable?.trim()).length} <small>/ {leaves.length}</small>
          </strong>
          <small>저장된 최하위 항목의 산출물이에요</small>
        </div>
        <div>
          <span>완료 기준 작성</span>
          <strong>
            {leaves.filter(row => row.acceptance?.trim()).length} <small>/ {leaves.length}</small>
          </strong>
          <small>숫자만으로 범위의 완전성을 보증하지 않아요</small>
        </div>
      </div>
      <details className="planning-help">
        <summary>WBS는 일정표와 무엇이 다른가요?</summary>
        <p>
          WBS는 프로젝트가 만들어야 할 결과와 필요한 일을 계층으로 나눈 범위 문서예요. 상위 항목의 범위를 하위 항목들이
          빠짐없이 나누고, 같은 일을 중복으로 포함하지 않는 것이 중요해요. 업무 순서와 실제 배정은 일정 화면에서
          관리합니다.
        </p>
        <p>
          ‘상세 보기’에서 저장된 산출물·책임 담당·완료 기준을 확인하세요. 목표 날짜와 예정 작업일은 저장 당시
          계획입니다. 현재 업무는 위의 WBS 표에서 관리하고, 제출 시점의 자료는 기준선에 보관하세요.
        </p>
      </details>
    </>
  );
}
