import { Button } from "@/components/ui/button";
import type { AnswerListFilter, evidenceFilterKeys } from "./answer-list";
import { citationSetStates } from "./contracts";
import { KeywordField } from "./keyword-field";
import type { OverviewPayload } from "./overview-cache";
import { unknownOfficialChannel, type OverviewConditionOption, type OverviewUrlScope } from "./overview-contracts";

export type ScopeTranslator = ((key:
  | "track"
  | "trackApi"
  | "trackConsumer"
  | "officialChannelVersion"
  | "unknownOfficialChannelVersion"
  | "automaticChannelVersion"
  | "conditionScopeTitle"
  | "automaticConditionScope"
  | "unavailableConditionOption"
  | "incompleteConditionBadge"
  | "conditionNoProtocol"
  | "conditionPolicyAutoOptional"
  | "conditionPolicyAutoRequired"
  | "conditionPolicyForcedRequired"
  | "conditionPolicyForced"
  | "conditionPolicyOff"
  | "conditionPolicyMissing"
  | "conditionPolicyMissingLegacy"
  | "conditionPolicyMismatch"
  | "region"
  | "regionHint"
  | "regionPlaceholder"
  | "observedRegion"
  | "observedRegionHint"
  | "requestedNetwork"
  | "scopeAny"
  | "networkOn"
  | "networkOff"
  | "networkUnknown"
  | "from"
  | "to"
  | "timeHint"
  | "applyFilters") => string)
  & ((key: "channelVersionOption", params: { name: string; version: string }) => string)
  & ((key: "conditionProtocolVersion", params: { protocol: string; version: string }) => string)
  & ((key: "conditionTool", params: { tool: string; version: string }) => string)
  & ((key: "conditionToolWithSources", params: { tool: string; version: string; sources: string }) => string)
  & ((key: "conditionNetwork", params: { mode: string }) => string);

const fieldClass = "h-10 w-full min-w-0 rounded-md border bg-background px-3 sm:w-auto";

export function channelVersionLabel(value: string, displayName: string | null, t: ScopeTranslator) {
  if (value === unknownOfficialChannel) return t("unknownOfficialChannelVersion");
  const [id, version] = value.split("@");
  return t("channelVersionOption", { name: displayName ?? id, version });
}

export function conditionScopeLabel(
  option: OverviewConditionOption,
  t: ScopeTranslator,
  options: { includeIncompleteSuffix?: boolean } = {},
) {
  const { includeIncompleteSuffix = true } = options;
  const modeText = option.requestedNetworkMode === "on"
    ? t("networkOn")
    : option.requestedNetworkMode === "off"
      ? t("networkOff")
      : t("networkUnknown");
  const policyText = option.policyMismatch
    ? t("conditionPolicyMismatch")
    : option.searchPolicy === "auto"
      ? (option.searchRequired ? t("conditionPolicyAutoRequired") : t("conditionPolicyAutoOptional"))
      : option.searchPolicy === "forced"
        ? (option.searchRequired ? t("conditionPolicyForcedRequired") : t("conditionPolicyForced"))
        : option.searchPolicy === "off"
          ? t("conditionPolicyOff")
          : option.requestedNetworkMode === "on"
            ? t("conditionPolicyMissing")
            : t("conditionPolicyMissingLegacy");
  const protocolText = option.protocolId && option.protocolVersion
    ? t("conditionProtocolVersion", { protocol: option.protocolId.slice(0, 8), version: String(option.protocolVersion) })
    : t("conditionNoProtocol");
  const parts = [
    t("conditionNetwork", { mode: modeText }),
    policyText,
    protocolText,
  ];
  if (option.searchTool && option.searchToolVersion) {
    parts.push(option.searchToolSources?.length
      ? t("conditionToolWithSources", {
        tool: option.searchTool,
        version: option.searchToolVersion,
        sources: option.searchToolSources.join(","),
      })
      : t("conditionTool", { tool: option.searchTool, version: option.searchToolVersion }));
  }
  if (includeIncompleteSuffix && option.incomplete) parts.push(t("incompleteConditionBadge"));
  return parts.join(" · ");
}

export type AnswerListForm = {
  filter: AnswerListFilter;
  evidenceFields: ReadonlyArray<{
    name: (typeof evidenceFilterKeys)[number];
    label: string;
    options: ReadonlyMap<string, string>;
  }>;
  clusters: ReadonlyArray<{ id: string; label: string }>;
  labels: {
    keyword: string;
    keywordHint: string;
    cluster: string;
    clusterAny: string;
    mentioned: string;
    recommended: string;
    officialSiteCited: string;
    citationSetState: string;
    citationStates: Record<(typeof citationSetStates)[number], string>;
    any: string;
    yes: string;
    no: string;
    unknown: string;
  };
};

function JudgmentField({
  id,
  name,
  label,
  value,
  labels,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  labels: Pick<AnswerListForm["labels"], "any" | "yes" | "no" | "unknown">;
}) {
  return (
    <label className="min-w-0 max-w-full break-words text-sm" htmlFor={id}>
      <span className="mb-1 block text-muted-foreground">{label}</span>
      <select id={id} name={name} key={value || "any"} defaultValue={value} className={fieldClass}>
        <option value="">{labels.any}</option>
        <option value="true">{labels.yes}</option>
        <option value="false">{labels.no}</option>
        <option value="unknown">{labels.unknown}</option>
      </select>
    </label>
  );
}

export function OverviewScopeForm({
  scope,
  t,
  list,
  channelOptions = [],
  conditionOptions = [],
}: {
  scope: OverviewUrlScope;
  t: ScopeTranslator;
  list?: AnswerListForm;
  channelOptions?: OverviewPayload["channelOptions"];
  conditionOptions?: OverviewPayload["conditionOptions"];
}) {
  const options = scope.channel && !channelOptions.some((option) => option.value === scope.channel)
    ? [...channelOptions, { value: scope.channel, displayName: null }]
    : channelOptions;
  const hasMissingCondition = Boolean(scope.condition && !conditionOptions.some((option) => option.value === scope.condition));

  return (
    <form className="flex min-w-0 max-w-full flex-wrap items-end gap-3 rounded-2xl border bg-secondary/40 p-4" method="get">
      <input type="hidden" name="brandId" value={scope.brandId} />
      {scope.channelId ? <input type="hidden" name="channelId" value={scope.channelId} /> : null}
      <label className="min-w-0 max-w-full break-words text-sm" htmlFor="overview-source-mode">
        <span className="mb-1 block text-muted-foreground">{t("track")}</span>
        <select
          id="overview-source-mode"
          name="sourceMode"
          key={scope.sourceMode}
          defaultValue={scope.sourceMode}
          className={fieldClass}
        >
          <option value="model_api">{t("trackApi")}</option>
          <option value="consumer_ui">{t("trackConsumer")}</option>
        </select>
      </label>
      {scope.sourceMode === "model_api" && options.length > 0 ? (
        <label className="min-w-0 max-w-full break-words text-sm" htmlFor="overview-channel">
          <span className="mb-1 block text-muted-foreground">{t("officialChannelVersion")}</span>
          <select
            id="overview-channel"
            name="channel"
            key={scope.channel ?? ""}
            defaultValue={scope.channel ?? ""}
            className={`${fieldClass} sm:max-w-64`}
          >
            <option value="">{t("automaticChannelVersion")}</option>
            {options.map(({ value, displayName }) => (
              <option key={value} value={value}>{channelVersionLabel(value, displayName, t)}</option>
            ))}
          </select>
        </label>
      ) : null}
      {scope.sourceMode === "model_api" && (conditionOptions.length > 0 || scope.condition) ? (
        <label className="min-w-0 max-w-full break-words text-sm" htmlFor="overview-condition">
          <span className="mb-1 block text-muted-foreground">{t("conditionScopeTitle")}</span>
          <select
            id="overview-condition"
            name="condition"
            key={scope.condition ?? ""}
            defaultValue={scope.condition ?? ""}
            className={`${fieldClass} sm:max-w-96`}
          >
            <option value="">{t("automaticConditionScope")}</option>
            {conditionOptions.map((option) => (
              <option key={option.value} value={option.value}>{conditionScopeLabel(option, t)}</option>
            ))}
            {hasMissingCondition && scope.condition ? (
              <option value={scope.condition}>{t("unavailableConditionOption")}</option>
            ) : null}
          </select>
        </label>
      ) : null}
      <label className="min-w-0 max-w-full break-words text-sm" htmlFor="overview-region">
        <span className="mb-1 block text-muted-foreground">{t("region")}</span>
        <input
          id="overview-region"
          name="region"
          defaultValue={scope.region ?? ""}
          maxLength={7}
          placeholder={t("regionPlaceholder")}
          autoComplete="off"
          aria-describedby="overview-region-hint"
          className={`${fieldClass} sm:w-36`}
        />
      </label>
      {list ? (
        <label className="min-w-0 max-w-full break-words text-sm" htmlFor="answer-observed-region">
          <span className="mb-1 block text-muted-foreground">{t("observedRegion")}</span>
          <input
            id="answer-observed-region"
            name="observedRegion"
            key={list.filter.observedRegion ?? ""}
            defaultValue={list.filter.observedRegion ?? ""}
            maxLength={7}
            placeholder={t("regionPlaceholder")}
            autoComplete="off"
            spellCheck={false}
            aria-describedby="answer-observed-region-hint"
            className={`${fieldClass} sm:w-44`}
          />
        </label>
      ) : null}
      <label className="min-w-0 max-w-full break-words text-sm" htmlFor="overview-network">
        <span className="mb-1 block text-muted-foreground">{t("requestedNetwork")}</span>
        <select
          id="overview-network"
          name="requestedNetworkMode"
          defaultValue={scope.requestedNetworkMode ?? ""}
          className={fieldClass}
        >
          <option value="">{t("scopeAny")}</option>
          <option value="on">{t("networkOn")}</option>
          <option value="off">{t("networkOff")}</option>
          <option value="unknown">{t("networkUnknown")}</option>
        </select>
      </label>
      <label className="min-w-0 max-w-full break-words text-sm sm:max-w-xs" htmlFor="overview-from">
        <span className="mb-1 block text-muted-foreground">{t("from")}</span>
        <input
          id="overview-from"
          name="from"
          defaultValue={scope.from ?? ""}
          placeholder="2026-11-20T00:00:00.000Z"
          autoComplete="off"
          spellCheck={false}
          aria-describedby="overview-time-hint"
          className={`${fieldClass} sm:w-72`}
        />
      </label>
      <label className="min-w-0 max-w-full break-words text-sm sm:max-w-xs" htmlFor="overview-to">
        <span className="mb-1 block text-muted-foreground">{t("to")}</span>
        <input
          id="overview-to"
          name="to"
          defaultValue={scope.to ?? ""}
          placeholder="2026-11-20T23:59:59.999Z"
          autoComplete="off"
          spellCheck={false}
          aria-describedby="overview-time-hint"
          className={`${fieldClass} sm:w-72`}
        />
      </label>
      {list ? (
        <>
          {list.filter.frozenQuestion ? (
            <>
              <input type="hidden" name="promptSetId" value={list.filter.frozenQuestion.promptSetId} />
              <input type="hidden" name="questionId" value={list.filter.frozenQuestion.questionId} />
            </>
          ) : null}
          <label className="min-w-0 max-w-full break-words text-sm sm:max-w-xs" htmlFor="answer-keyword">
            <span className="mb-1 block text-muted-foreground">{list.labels.keyword}</span>
            <KeywordField
              key={list.filter.q ?? ""}
              id="answer-keyword"
              name="q"
              defaultValue={list.filter.q ?? ""}
              hintId="answer-keyword-hint"
              className={`${fieldClass} sm:w-64`}
            />
          </label>
          <label className="min-w-0 max-w-full break-words text-sm" htmlFor="answer-cluster">
            <span className="mb-1 block text-muted-foreground">{list.labels.cluster}</span>
            <select id="answer-cluster" name="clusterId" key={list.filter.cluster ?? "all"} defaultValue={list.filter.cluster ?? ""} className={`${fieldClass} sm:max-w-xs`}>
              <option value="">{list.labels.clusterAny}</option>
              {list.clusters.map((cluster) => (
                <option key={cluster.id} value={cluster.id}>{cluster.label}</option>
              ))}
            </select>
          </label>
          <JudgmentField id="answer-mentioned" name="mentioned" label={list.labels.mentioned} value={list.filter.mentioned ?? ""} labels={list.labels} />
          <JudgmentField id="answer-recommended" name="recommended" label={list.labels.recommended} value={list.filter.recommended ?? ""} labels={list.labels} />
          <JudgmentField id="answer-cited" name="officialSiteCited" label={list.labels.officialSiteCited} value={list.filter.officialSiteCited ?? ""} labels={list.labels} />
          <label className="min-w-0 max-w-full break-words text-sm" htmlFor="answer-citation-set-state">
            <span className="mb-1 block text-muted-foreground">{list.labels.citationSetState}</span>
            <select
              id="answer-citation-set-state"
              name="citationSetState"
              key={list.filter.citationSetState ?? "any"}
              defaultValue={list.filter.citationSetState ?? ""}
              className={fieldClass}
            >
              <option value="">{list.labels.any}</option>
              {citationSetStates.map((state) => (
                <option key={state} value={state}>{list.labels.citationStates[state]}</option>
              ))}
            </select>
          </label>
          {list.evidenceFields.map(({ name, label, options }) => (
            <label key={name} className="w-full min-w-0 max-w-full break-words text-sm sm:w-auto">
              <span className="mb-1 block text-muted-foreground">{label}</span>
              <select
                name={name}
                key={list.filter[name] ?? ""}
                defaultValue={list.filter[name] ?? ""}
                className={`${fieldClass} max-w-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`}
              >
                <option value="">{list.labels.any}</option>
                {Array.from(options, ([value, text]) => <option key={value} value={value}>{text}</option>)}
              </select>
            </label>
          ))}
        </>
      ) : null}
      <div className="flex items-end">
        <Button type="submit" variant={list ? "default" : "outline"} className={list ? "min-h-10 max-w-full whitespace-normal" : "h-auto max-w-full whitespace-normal"}>{t("applyFilters")}</Button>
      </div>
      {list ? <p id="answer-keyword-hint" className="basis-full break-words text-xs leading-5 text-muted-foreground">{list.labels.keywordHint}</p> : null}
      <p id="overview-region-hint" className="basis-full break-words text-xs leading-5 text-muted-foreground">{t("regionHint")}</p>
      {list ? <p id="answer-observed-region-hint" className="basis-full break-words text-xs leading-5 text-muted-foreground">{t("observedRegionHint")}</p> : null}
      <p id="overview-time-hint" className="basis-full break-words text-xs leading-5 text-muted-foreground">{t("timeHint")}</p>
    </form>
  );
}
