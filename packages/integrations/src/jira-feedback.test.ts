import { expect, test } from "bun:test";
import { jiraFeedbackRows, jiraFeedbackCompany } from "./jira-feedback";
test("rows", () => {
  const [row] = jiraFeedbackRows([{ issueId: "1", key: "KAN-1", channel: "feedback_issue", summary: "SSO", description: "Company: Globex\nCustomer: Hank\nARR: $48,000\nThey need Okta.", reporterName: "Rep", reporterEmail: "rep@ourco.com", company: "", created: "", url: "" }]);
  expect(row!.company).toBe("Globex"); expect(row!.customerName).toBe("Hank"); expect(row!.arr).toBe("48000"); expect(row!.source).toBe("Jira"); expect(row!.externalSourceId).toBe("jira:1");
  expect(jiraFeedbackCompany({ company: "", reporterEmail: "a@northwind-hvac.co.uk", reporterName: "A" })).toBe("Northwind Hvac");
  expect(jiraFeedbackCompany({ company: "", reporterEmail: "a@gmail.com", reporterName: "Ann" })).toBe("Ann");
});
