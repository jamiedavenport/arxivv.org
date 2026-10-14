const envelope = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/">
  <responseDate>2026-10-14T00:00:00Z</responseDate>
  <request>http://oaipmh.arxiv.org/oai</request>
  ${body}
</OAI-PMH>`;

const record = (id: string, extra = "") => `<record>
  <header><identifier>oai:arXiv.org:${id}</identifier><datestamp>2026-10-13</datestamp></header>
  <metadata>
    <arXivRaw xmlns="http://arxiv.org/OAI/arXivRaw/">
      <id>${id}</id>
      <submitter>A. Author</submitter>
      <version version="v2"><date>Tue, 13 Oct 2026 10:00:00 GMT</date><size>20kb</size><source_type>D</source_type></version>
      <version version="v1"><date>Mon, 12 Oct 2026 09:30:00 GMT</date><size>10kb</size></version>
      <title>A   Title
        Across Lines &amp; More</title>
      <authors>A. Author, B. Author</authors>
      <categories>math.AG hep-th</categories>
      ${extra}
      <abstract>  First line
        second line.
      </abstract>
    </arXivRaw>
  </metadata>
</record>`;

export const listWithToken = envelope(`<ListRecords>
  ${record("hep-th/9901001", "<doi>10.1000/xyz123</doi><journal-ref>J. Phys. 1 (1999) 1</journal-ref><report-no>YITP-99-1</report-no><msc-class>14J32</msc-class><acm-class>F.2.2</acm-class>")}
  <record><header status="deleted"><identifier>oai:arXiv.org:2610.00001</identifier><datestamp>2026-10-13</datestamp></header></record>
  ${record("2610.00002")}
  <resumptionToken cursor="0" completeListSize="2500">token|1001</resumptionToken>
</ListRecords>`);

export const listLastPage = envelope(`<ListRecords>
  ${record("2610.00003")}
  <resumptionToken cursor="2000" completeListSize="2500"></resumptionToken>
</ListRecords>`);

export const noRecordsMatch = envelope(
  `<error code="noRecordsMatch">The combination of the values of the from, until, set and metadataPrefix arguments results in an empty list.</error>`,
);

export const idDoesNotExist = envelope(
  `<error code='idDoesNotExist'>The value of the identifier argument is unknown or illegal in this repository. Reason: Nothing found for this ID</error>`,
);

export const latexmlPage = `<!DOCTYPE html><html><head><title>Paper</title></head><body><div class="ltx_page_main"><article class="ltx_document">Hi</article></div></body></html>`;

export const noDocumentPage = `<!DOCTYPE html><html><head><title> | arXiv e-print repository</title></head><body><h1>No document for '1706.03762v99'</h1></body></html>`;
