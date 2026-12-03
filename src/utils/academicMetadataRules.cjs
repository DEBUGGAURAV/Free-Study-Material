/**
 * Shared Academic PDF & Filename Metadata Detection Rules (CommonJS)
 * Used seamlessly by both Node backend (/api/upload/detect-metadata) and React Bulk Uploader.
 */

const SUBJECT_RULES = [
  { pattern: /\b(bcs301|kcs301|ncs301|data\s*structures?|dsa)\b/i, subject: "Data Structures & Algorithms", branch: "CSE" },
  { pattern: /\b(bcs401|kcs401|operating\s*systems?|\bos\b)\b/i, subject: "Operating Systems", branch: "CSE" },
  { pattern: /\b(bcs501|kcs501|dbms|database\s*management)\b/i, subject: "Database Management Systems (DBMS)", branch: "CSE" },
  { pattern: /\b(bcs503|kcs503|daa|design\s*(?:and|&)\s*analysis\s*of\s*algorithms?)\b/i, subject: "Design & Analysis of Algorithms (DAA)", branch: "CSE" },
  { pattern: /\b(bcs603|kcs603|computer\s*networks?|\bcn\b)\b/i, subject: "Computer Networks", branch: "CSE" },
  { pattern: /\b(bcs302|kcs302|coa|computer\s*organization\s*(?:and|&)?\s*architecture)\b/i, subject: "Computer Organization & Architecture", branch: "CSE" },
  { pattern: /\b(tafl|toc|automata|formal\s*languages?|kcs402|bcs402)\b/i, subject: "Theory of Automata & Formal Languages", branch: "CSE" },
  { pattern: /\b(compiler\s*design|kcs502|bcs502)\b/i, subject: "Compiler Design", branch: "CSE" },
  { pattern: /\b(software\s*engineering|\bsse\b|kcs601|bcs601)\b/i, subject: "Software Engineering", branch: "CSE" },
  { pattern: /\b(web\s*tech(?:nology)?|html|css|react|javascript|kcs602)\b/i, subject: "Web Technology", branch: "CSE" },
  { pattern: /\b(artificial\s*intelligence|\bai\b|kcs071|bcs701)\b/i, subject: "Artificial Intelligence", branch: "AIML" },
  { pattern: /\b(machine\s*learning|\bml\b|deep\s*learning|neural\s*network|bai501|kcs055)\b/i, subject: "Machine Learning", branch: "AIML" },
  { pattern: /\b(cloud\s*computing|aws|docker|kcs713)\b/i, subject: "Cloud Computing", branch: "CSE" },
  { pattern: /\b(cyber\s*security|network\s*security|cryptography|css|koe069)\b/i, subject: "Cyber Security & Cryptography", branch: "CSE" },
  { pattern: /\b(python\s*programming|bcc302|knc302|python)\b/i, subject: "Python Programming", branch: "CSE" },
  { pattern: /\b(java|object\s*oriented|oops?|kcs403|bcs403)\b/i, subject: "Object Oriented Programming (OOPS)", branch: "CSE" },
  { pattern: /\b(c\s*programming|pps|programming\s*for\s*problem\s*solving|bcs101|bcs201)\b/i, subject: "Programming for Problem Solving (C)", branch: "1st Year" },
  { pattern: /\b(discrete\s*mathematics?|dstl|discrete\s*structures?|bcs303|kcs303)\b/i, subject: "Discrete Mathematics (DSTL)", branch: "CSE" },
  { pattern: /\b(engineering\s*math(?:ematics)?|bas103|bas203|bas303|kas103|kas203|m1|m2|m3|m4)\b/i, subject: "Engineering Mathematics", branch: "1st Year" },
  { pattern: /\b(engineering\s*physics?|bas101|bas201|kas101)\b/i, subject: "Engineering Physics", branch: "1st Year" },
  { pattern: /\b(engineering\s*chemistry|bas102|bas202|kas102)\b/i, subject: "Engineering Chemistry", branch: "1st Year" },
  { pattern: /\b(basic\s*electrical|bee|bee101|kee101|electrical\s*machines?|power\s*system)\b/i, subject: "Electrical Engineering", branch: "EE" },
  { pattern: /\b(electronics|bec101|kec101|digital\s*logic|dsd|digital\s*electronics|vlsi|microprocessor|signals?)\b/i, subject: "Electronics & Digital Systems", branch: "ECE" },
  { pattern: /\b(thermodynamics|fluid\s*mechanics|strength\s*of\s*materials|\bsom\b|heat\s*transfer|mechanical|bme)\b/i, subject: "Mechanical Engineering", branch: "ME" },
  { pattern: /\b(surveying|structural\s*analysis|geotechnical|concrete|civil\s*engineering|bce)\b/i, subject: "Civil Engineering", branch: "CE" },
  { pattern: /\b(soft\s*skills?|communication\s*skills?|technical\s*communication|bas105|bas205)\b/i, subject: "Technical Communication & Soft Skills", branch: "1st Year" },
  { pattern: /\b(environment|ecology|uhv|universal\s*human\s*values|bve301|knc301|constitutions?)\b/i, subject: "Human Values / Environmental Studies", branch: "All" },
];

const BRANCH_PATTERNS = [
  { branch: "AIML", pattern: /\b(aiml|ai\s*&\s*ml|artificial\s*intelligence\s*(?:and|&)?\s*machine\s*learning|data\s*science|\bds\b)\b/i },
  { branch: "CSE", pattern: /\b(cse|computer\s*science|bcs\d{3}|kcs\d{3})\b/i },
  { branch: "IT", pattern: /\b(information\s*technology|\bit\b|bit\d{3}|kit\d{3})\b/i },
  { branch: "ECE", pattern: /\b(ece|electronics?\s*(?:and|&)?\s*communication|bec\d{3}|kec\d{3})\b/i },
  { branch: "EE", pattern: /\b(\bee\b|\beee\b|electrical\s*engineering|bee\d{3}|kee\d{3})\b/i },
  { branch: "ME", pattern: /\b(\bme\b|mechanical\s*engineering|bme\d{3}|kme\d{3})\b/i },
  { branch: "CE", pattern: /\b(\bce\b|civil\s*engineering|bce\d{3}|kce\d{3})\b/i },
];

const GENERIC_FILENAMES = /^(?:doc(?:ument)?|scan(?:ned)?|notes?|pdf|file|img|page|new\s*doc|download|unnamed|merged|output|chapter|\d+)(?:[\s_-]*\d+)?$/i;

function toTitleCase(str) {
  const minor = new Set(["of", "and", "in", "for", "to", "the", "a", "an", "by", "on", "with"]);
  return String(str || "")
    .split(/\s+/)
    .filter(Boolean)
    .map((word, idx) => {
      if (/^[A-Z0-9]{2,6}$/.test(word)) return word; // Preserve acronyms like DBMS, OS, CSE, AKTU
      const lower = word.toLowerCase();
      if (idx > 0 && minor.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function cleanFilenameBase(filename) {
  return String(filename || "")
    .replace(/\.[a-zA-Z0-9]{2,5}$/, "")
    .replace(/\[[^\]]*\]|\([^)]*(?:copy|final|compressed|pdf|scan|merged)[^)]*\)/gi, " ")
    .replace(/\b(?:compressed|final|latest|updated|ilovepdf|camscanner|scanner|watermarked|fsm)\b/gi, " ")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function detectCourse(combinedText) {
  if (/\bm\.?\s*tech\b/i.test(combinedText)) return "M.Tech";
  if (/\bmca\b/i.test(combinedText)) return "MCA";
  if (/\bbca\b/i.test(combinedText)) return "BCA";
  if (/\bb\.?\s*sc\b/i.test(combinedText)) return "B.Sc";
  if (/\bdiploma|polytechnic\b/i.test(combinedText)) return "Diploma";
  if (/\bmba\b/i.test(combinedText)) return "MBA";
  if (/\bb\.?\s*tech|aktu|semester|engineering|bcs\d{3}|kcs\d{3}\b/i.test(combinedText)) return "B.Tech";
  return "B.Tech";
}

function detectYear(combinedText) {
  if (/\b(?:1st|first)\s*year\b|\bsem(?:ester)?\s*[-:]?\s*(?:1|2|i|ii)\b|\b(?:1st|2nd)\s*sem(?:ester)?\b/i.test(combinedText)) {
    return "1st Year";
  }
  if (/\b(?:2nd|second)\s*year\b|\bsem(?:ester)?\s*[-:]?\s*(?:3|4|iii|iv)\b|\b(?:3rd|4th)\s*sem(?:ester)?\b/i.test(combinedText)) {
    return "2nd Year";
  }
  if (/\b(?:3rd|third)\s*year\b|\bsem(?:ester)?\s*[-:]?\s*(?:5|6|v|vi)\b|\b(?:5th|6th)\s*sem(?:ester)?\b/i.test(combinedText)) {
    return "3rd Year";
  }
  if (/\b(?:4th|fourth|final)\s*year\b|\bsem(?:ester)?\s*[-:]?\s*(?:7|8|vii|viii)\b|\b(?:7th|8th)\s*sem(?:ester)?\b/i.test(combinedText)) {
    return "4th Year";
  }
  return "All Years / General";
}

function extractUnitTag(combinedText) {
  const unitMatch = combinedText.match(/\b(?:unit|module|chapter)\s*[-:]?\s*(\d{1,2}|i{1,3}|iv|v)\b/i);
  if (unitMatch) return `Unit ${unitMatch[1].toUpperCase()}`;
  if (/\b(pyq|previous\s*year\s*questions?|question\s*paper)\b/i.test(combinedText)) return "PYQs";
  if (/\b(quantum|important\s*questions?|imp\s*ques)\b/i.test(combinedText)) return "Exam Revision";
  if (/\b(lab\s*manual|practical|experiment)\b/i.test(combinedText)) return "Lab Manual";
  return "";
}

function extractSubjectCode(combinedText) {
  const codeMatch = combinedText.match(/\b([BK][A-Z]{2}[- ]?\d{3})\b/i);
  return codeMatch ? codeMatch[1].toUpperCase().replace(/\s+/g, "") : "";
}

function extractFirstMeaningfulLine(firstPageText) {
  const lines = String(firstPageText || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length >= 6 && l.length <= 95);

  const ignored = /^(?:page\s*\d+|table\s*of\s*contents|index|dr\.?\s*a\.?\s*p\.?\s*j\.?|aktu|institute\s*of\s*technology|department\s*of|www\.|https?:|©)/i;
  for (const line of lines.slice(0, 12)) {
    if (ignored.test(line)) continue;
    if (/^\d+$/.test(line)) continue;
    if (/[a-zA-Z]{3,}/.test(line)) {
      return line;
    }
  }
  return "";
}

function matchExistingBranch(candidateBranch, existingBranches = []) {
  if (!candidateBranch) return "";
  const list = Array.isArray(existingBranches) ? existingBranches : [];
  const lowerCand = candidateBranch.toLowerCase();
  const exact = list.find((b) => String(b).trim().toLowerCase() === lowerCand);
  if (exact) return exact;
  return candidateBranch;
}

function parseAcademicMetadata({ filename = "", firstPageText = "", existingBranches = [] } = {}) {
  const cleanedName = cleanFilenameBase(filename);
  const snippet = String(firstPageText || "").slice(0, 2200);
  const combinedText = `${cleanedName}\n${snippet}`;

  const subjectCode = extractSubjectCode(combinedText);
  const unitTag = extractUnitTag(combinedText);
  const course = detectCourse(combinedText);
  const year = detectYear(combinedText);

  let detectedSubject = "";
  let inferredBranch = "";

  for (const rule of SUBJECT_RULES) {
    if (rule.pattern.test(combinedText)) {
      detectedSubject = rule.subject;
      inferredBranch = rule.branch;
      break;
    }
  }

  for (const bRule of BRANCH_PATTERNS) {
    if (bRule.pattern.test(combinedText)) {
      inferredBranch = bRule.branch;
      break;
    }
  }

  if (!inferredBranch && year === "1st Year") {
    inferredBranch = "1st Year";
  }

  const branch = matchExistingBranch(inferredBranch || "CSE", existingBranches);

  // Determine strongest title candidate
  const headingLine = extractFirstMeaningfulLine(snippet);
  let title = "";
  if (cleanedName && !GENERIC_FILENAMES.test(cleanedName) && cleanedName.length >= 4) {
    title = toTitleCase(cleanedName);
  } else if (headingLine) {
    title = headingLine.length <= 72 ? headingLine : `${headingLine.slice(0, 69).trim()}...`;
  } else if (detectedSubject) {
    title = detectedSubject;
  } else {
    title = "Study Material Notes";
  }

  if (unitTag && !new RegExp(unitTag.replace(/\s+/g, "\\s*"), "i").test(title)) {
    title = `${title} - ${unitTag}`;
  }
  if (subjectCode && !title.toUpperCase().includes(subjectCode) && title.length < 55) {
    title = `${subjectCode} ${title}`;
  }

  if (!detectedSubject) {
    detectedSubject = headingLine && headingLine.length <= 48
      ? toTitleCase(headingLine.replace(/\b(unit|module|chapter)\s*\d+\b/gi, "").trim())
      : toTitleCase(cleanedName.replace(/\b(unit|module|chapter)\s*\d+\b/gi, "").trim()) || "General Studies";
  }

  const descParts = [
    detectedSubject || title,
    unitTag ? `(${unitTag})` : "",
    branch && branch !== "All" ? `for ${branch}` : "",
    year && year !== "All Years / General" ? `- ${year}` : "",
    course ? `[${course}]` : "",
  ].filter(Boolean);

  const description = `${descParts.join(" ")}${subjectCode ? ` • Code: ${subjectCode}` : ""}`.slice(0, 220);

  let score = 0;
  if (detectedSubject && detectedSubject !== "General Studies") score += 2;
  if (inferredBranch) score += 1;
  if (year !== "All Years / General") score += 1;
  if (unitTag || subjectCode) score += 1;
  const confidence = score >= 3 ? "high" : score >= 1 ? "medium" : "low";

  return {
    title: title.slice(0, 120),
    subject: detectedSubject.slice(0, 80),
    branch: branch || "CSE",
    course,
    year,
    description,
    unitTag,
    subjectCode,
    confidence,
    source: "smart-parser",
  };
}

module.exports = {
  parseAcademicMetadata,
  cleanFilenameBase,
  detectYear,
  detectCourse,
};
