import * as d3 from "d3";
import type { Issue } from "./utils";

// onIgnore(issue, account): hide this kind of issue for an account (or a pattern like Expenses:*)
export function renderIssues(issues: Issue[], onIgnore: (issue: string, account: string) => void) {
  const id = "#d3-diagnosis";
  const root = d3.select(id);
  root.selectAll("*").remove();

  const issue = root
    .selectAll("div")
    .data(issues)
    .enter()
    .append("div")
    .attr("class", "column is-6")
    .append("div")
    .attr("class", (i) => `message invertable is-${i.level}`);

  issue
    .append("div")
    .attr("class", "message-header")
    .html((i) => `<p>${i.summary}</p>`);

  issue
    .append("div")
    .attr("class", "message-body")
    .html((i) => `${i.description} <br/> <br/> ${i.details}`);

  const actions = issue
    .filter((i) => !!i.account)
    .select(".message-body")
    .append("div")
    .attr("class", "buttons mt-3");
  actions
    .append("button")
    .attr("class", "button is-small")
    .text((i) => `It's fine for ${i.account}`)
    .on("click", (_e, i) => onIgnore(i.summary, i.account));
  // A group: refunds and reversals are usually fine for every expense (income) account; a negative
  // balance for every account of a parent, e.g. Assets:Receivables (you owe the person).
  const group = (i: Issue) =>
    i.summary === "Negative Balance"
      ? i.account.split(":").slice(0, -1).join(":")
      : i.account.split(":")[0];
  actions
    .filter((i) => group(i).includes(":") || i.summary !== "Negative Balance")
    .append("button")
    .attr("class", "button is-small")
    .text((i) => `…for all ${group(i)}`)
    .on("click", (_e, i) => onIgnore(i.summary, group(i) + ":*"));
}
