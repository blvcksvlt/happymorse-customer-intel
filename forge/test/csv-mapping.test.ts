import { describe, expect, test } from "bun:test";
import { decodeFileData, feedbackInputs, guessMapping, mappingProblem, readCsv } from "../src/frontend/app/csv-mapping";

const csv = "\uFEFFFeedback,Customer,Account,Channel,Created,ID\n\"Export is slow, really\",Ana,Acme,Zendesk,2026-11-02,T-1\nNeed SSO,Bo,Globex,,,T-2\n";

describe("CSV upload", () => {
  test("decodes base64 data URLs with UTF-8", () => {
    const encoded = `data:text/csv;base64,${Buffer.from("text\nCafé").toString("base64")}`;
    expect(decodeFileData(encoded)).toBe("text\nCafé");
    expect(decodeFileData("plain,text")).toBe("plain,text");
    expect(decodeFileData(Buffer.from("a,b\nCafé,2").toString("base64"))).toBe("a,b\nCafé,2");
    expect(decodeFileData("feedback\nhello")).toBe("feedback\nhello");
  });

  test("guesses columns like the web app", () => {
    const file = readCsv(csv);
    expect(file.headers[0]).toBe("Feedback");
    expect(guessMapping(file)).toEqual({ feedbackText: "Feedback", customerName: "Customer", company: "Account", source: "Channel", date: "Created", externalSourceId: "ID" });
  });

  test("fills source and date defaults and blocks missing required columns", () => {
    const file = readCsv(csv);
    const inputs = feedbackInputs(file, guessMapping(file), "2026-12-18");
    expect(inputs[0]).toMatchObject({ feedbackText: "Export is slow, really", company: "Acme", source: "Zendesk", externalSourceId: "T-1" });
    expect(inputs[1]).toMatchObject({ source: "CSV import", date: "2026-12-18" });
    expect(mappingProblem(file, { feedbackText: "Feedback" })).toContain("Customer name");
  });

  test("rejects an ID column whose values repeat", () => {
    const file = readCsv("text,customer,company,id\na b c,A,X,1\nd e f,B,Y,1\n");
    expect(guessMapping(file).externalSourceId).toBeUndefined();
    expect(mappingProblem(file, { feedbackText: "text", customerName: "customer", company: "company", externalSourceId: "id" })).toContain("repeats");
  });
});
