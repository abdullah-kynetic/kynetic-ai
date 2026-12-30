"""Phone classification. Only a number tied to the owner as a cell is kept. Everything else is dropped."""
import re
from .normalize import norm_phone

PHONE = re.compile(r"(?:\+?1[\s.\-]*)?\(?\b\d{3}\)?[\s.\-]*\d{3}[\s.\-]*\d{4}\b")
CELL_WORDS = re.compile(r"\b(cell|mobile|direct line|personal)\b", re.I)
NOT_OWNER = re.compile(r"\b(office|main|toll[- ]free|fax|dispatch|sales|estimator|estimating|project manager|manager|"
                       r"coordinator|receptionist|assistant|installer|foreman|employee|staff|support|service|warranty)\b", re.I)


def classify(context, owner_name):
    """'owner_cell' only when the owner's name AND a cell word sit near the number and no office/employee word does."""
    if not owner_name or not context:
        return "unclassified"
    c = context.lower()
    parts = [p for p in re.split(r"\s+", owner_name.lower()) if len(p) > 1]
    named = bool(parts) and all(p in c for p in parts[:2])
    if NOT_OWNER.search(context):
        return "employee_or_office"
    if named and CELL_WORDS.search(context):
        return "owner_cell"
    return "unclassified"


def extract_owner_cells(text, owner_name, source_url, as_of):
    """Return (kept owner cells, counts of discarded by class). Discarded numbers are never stored."""
    kept, discarded = [], {}
    seen = set()
    for m in PHONE.finditer(text or ""):
        num = norm_phone(m.group(0))
        if not num or num in seen:
            continue
        seen.add(num)
        ls = text.rfind("\n", 0, m.start()) + 1
        le = text.find("\n", m.end())
        ctx = text[ls: le if le != -1 else len(text)]
        cls = classify(ctx, owner_name)
        if cls == "owner_cell":
            kept.append({"number": num, "label": "owner_cell", "source": source_url, "as_of": as_of})
        else:
            discarded[cls] = discarded.get(cls, 0) + 1
    return kept, discarded
