(function () {
  var CFG = __H2P_CONFIG__;
  var pages = CFG.pages || [];
  var XHTML = "http://www.w3.org/1999/xhtml";
  var SVG_NS = "http://www.w3.org/2000/svg";
  var SKIP = {
    SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, HEAD: 1, META: 1, LINK: 1,
    TITLE: 1, BASE: 1, INPUT: 1, TEXTAREA: 1, SELECT: 1, OPTION: 1, BR: 1, WBR: 1
  };
  var GENERIC = {
    "sans-serif": ["Arial", "Microsoft YaHei"],
    "serif": ["Times New Roman", "SimSun"],
    "monospace": ["Consolas", "SimSun"],
    "cursive": ["Segoe Script", "KaiTi"],
    "fantasy": ["Segoe UI", "Microsoft YaHei"],
    "system-ui": ["Segoe UI", "Microsoft YaHei"],
    "-apple-system": ["Segoe UI", "Microsoft YaHei"],
    "blinkmacsystemfont": ["Segoe UI", "Microsoft YaHei"],
    "ui-sans-serif": ["Segoe UI", "Microsoft YaHei"],
    "ui-serif": ["Times New Roman", "SimSun"],
    "ui-monospace": ["Consolas", "SimSun"],
    "emoji": ["Segoe UI Emoji", "Segoe UI Emoji"],
    "math": ["Cambria Math", "Cambria Math"]
  };
  var CJK_FONT =
    /yahei|pingfang|heiti|simhei|simsun|songti|kaiti|fangsong|dengxian|noto.*(cjk|sc|tc|jp|kr)|source han|hiragino|meiryo|malgun|黑体|宋体|楷体|仿宋|微软雅黑|微软|等线|幼圆|隶书|新宋体|华文/i;

  var out = { lines: [], images: [], stats: { textNodes: 0, fragments: 0, skippedLines: 0 } };
  var blocks = new Map();
  var orderCounter = 0;
  // @font-face fonts are loaded in this browser but are not installed for
  // PowerPoint. Skip them in favour of the next family in the author's own
  // fallback stack so the editable text keeps a close, locally available face.
  var WEB_FONTS = new Set();
  try {
    if (document.fonts && document.fonts.forEach) {
      document.fonts.forEach(function (face) {
        WEB_FONTS.add(String(face.family || "").replace(/^["']|["']$/g, "").toLowerCase());
      });
    }
  } catch (error) {}

  function round2(value) {
    return Math.round(value * 100) / 100;
  }

  function splitFamilies(list) {
    var result = [];
    var current = "";
    var quote = "";
    for (var i = 0; i < list.length; i += 1) {
      var ch = list[i];
      if (quote) {
        if (ch === quote) quote = "";
        else current += ch;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ",") {
        if (current.trim()) result.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    if (current.trim()) result.push(current.trim());
    return result;
  }

  function pickFonts(fontFamily) {
    var families = splitFamilies(fontFamily || "");
    var latin = "";
    var ea = "";
    for (var i = 0; i < families.length; i += 1) {
      var name = families[i];
      var key = name.toLowerCase();
      var mapped = GENERIC[key];
      if (mapped) {
        if (!latin) latin = mapped[0];
        if (!ea) ea = mapped[1];
        continue;
      }
      if (WEB_FONTS.has(key)) continue;
      if (!latin) latin = name;
      if (!ea && CJK_FONT.test(name)) ea = name;
    }
    if (!latin) latin = "Microsoft YaHei";
    if (!ea) ea = latin;
    return { latin: latin, ea: ea };
  }

  function parseColor(raw) {
    if (!raw) return null;
    var text = String(raw).trim();
    var match = /^rgba?\(\s*([0-9.]+)[ ,]+([0-9.]+)[ ,]+([0-9.]+)(?:[ ,/]+([0-9.]+%?))?\s*\)$/i.exec(text);
    if (match) {
      var alpha = 1;
      if (match[4] !== undefined) {
        alpha = match[4].indexOf("%") >= 0 ? parseFloat(match[4]) / 100 : parseFloat(match[4]);
      }
      return {
        r: Math.max(0, Math.min(255, Math.round(parseFloat(match[1])))),
        g: Math.max(0, Math.min(255, Math.round(parseFloat(match[2])))),
        b: Math.max(0, Math.min(255, Math.round(parseFloat(match[3])))),
        a: isNaN(alpha) ? 1 : Math.max(0, Math.min(1, alpha))
      };
    }
    var srgb = /^color\(srgb\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)(?:\s*\/\s*([0-9.]+%?))?\)$/i.exec(text);
    if (srgb) {
      var alpha2 = 1;
      if (srgb[4] !== undefined) {
        alpha2 = srgb[4].indexOf("%") >= 0 ? parseFloat(srgb[4]) / 100 : parseFloat(srgb[4]);
      }
      return {
        r: Math.round(Math.max(0, Math.min(1, parseFloat(srgb[1]))) * 255),
        g: Math.round(Math.max(0, Math.min(1, parseFloat(srgb[2]))) * 255),
        b: Math.round(Math.max(0, Math.min(1, parseFloat(srgb[3]))) * 255),
        a: isNaN(alpha2) ? 1 : Math.max(0, Math.min(1, alpha2))
      };
    }
    return null;
  }

  function applyTransform(text, transform) {
    if (transform === "uppercase") return text.toUpperCase();
    if (transform === "lowercase") return text.toLowerCase();
    if (transform === "capitalize") {
      return text.replace(/(^|\s)(\S)/g, function (all, space, letter) {
        return space + letter.toUpperCase();
      });
    }
    return text;
  }

  function effectiveOpacity(element) {
    var value = 1;
    var current = element;
    while (current && current.nodeType === 1) {
      var opacity = parseFloat(getComputedStyle(current).opacity);
      if (!isNaN(opacity)) value *= opacity;
      if (value < 0.01) return 0;
      current = current.parentElement;
    }
    return value;
  }

  function addFragment(block, text, left, top, right, bottom, style, order) {
    if (!text || right - left < 0.05 || bottom - top < 0.05) return;
    var list = blocks.get(block);
    if (!list) {
      list = [];
      blocks.set(block, list);
    }
    list.push({
      text: text,
      left: left,
      top: top,
      right: right,
      bottom: bottom,
      style: style,
      order: order
    });
    out.stats.fragments += 1;
  }

  function styleOf(parent) {
    var cs = getComputedStyle(parent);
    var fill = "";
    try {
      fill = cs.getPropertyValue("-webkit-text-fill-color") || cs.color;
    } catch (error) {
      fill = cs.color;
    }
    var color = parseColor(fill);
    return {
      cs: cs,
      color: color,
      fonts: pickFonts(cs.fontFamily)
    };
  }

  function addText(node, block) {
    var raw = node.nodeValue;
    if (!raw) return;
    out.stats.textNodes += 1;
    var parent = node.parentElement;
    if (!parent) return;
    var computed = styleOf(parent);
    var cs = computed.cs;
    if (computed.color && computed.color.a <= 0.005) return;
    var opacity = effectiveOpacity(parent);
    if (opacity <= 0.005) return;

    var fontSize = parseFloat(cs.fontSize) || 16;
    var weight = parseInt(cs.fontWeight, 10);
    if (isNaN(weight)) weight = 400;
    var line = cs.textDecorationLine || cs.textDecoration || "";
    var style = {
      font: computed.fonts.latin,
      ea: computed.fonts.ea,
      size: fontSize,
      weight: weight,
      italic: cs.fontStyle === "italic" || cs.fontStyle === "oblique",
      color: computed.color ? [computed.color.r, computed.color.g, computed.color.b] : [0, 0, 0],
      alpha: computed.color ? computed.color.a * opacity : opacity,
      underline: line.indexOf("underline") >= 0,
      strike: line.indexOf("line-through") >= 0,
      spacing: cs.letterSpacing === "normal" ? 0 : parseFloat(cs.letterSpacing) || 0,
      valign: cs.verticalAlign === "super" ? 1 : cs.verticalAlign === "sub" ? -1 : 0,
      transform: cs.textTransform || "none"
    };

    var whiteSpace = cs.whiteSpace || "normal";
    var collapsing =
      whiteSpace === "normal" ||
      whiteSpace === "nowrap" ||
      whiteSpace === "pre-line";

    var range = document.createRange();
    range.selectNodeContents(node);
    var rectList = [];
    var rawRects = range.getClientRects();
    for (var i = 0; i < rawRects.length; i += 1) {
      if (rawRects[i].width > 0.05 && rawRects[i].height > 0.05) {
        rectList.push(rawRects[i]);
      }
    }
    var order = orderCounter;
    orderCounter += 1;

    if (rectList.length === 1) {
      var whole = raw;
      if (collapsing) whole = whole.replace(/\s+/g, " ");
      whole = applyTransform(whole, style.transform);
      var rect = rectList[0];
      addFragment(
        block,
        whole,
        rect.left,
        rect.top,
        rect.right,
        rect.bottom,
        style,
        order
      );
      return;
    }

    // Multi-line text: walk graphemes through a Range so every character keeps
    // its true line rectangle. This also gives us the browser's own line wrap.
    var chars = Array.from(raw);
    var offset = 0;
    var segment = null;

    function flush() {
      if (!segment) return;
      var text = applyTransform(segment.text, style.transform);
      addFragment(
        block,
        text,
        segment.left,
        segment.top,
        segment.right,
        segment.bottom,
        style,
        order
      );
      segment = null;
    }

    for (var c = 0; c < chars.length; c += 1) {
      var character = chars[c];
      range.setStart(node, offset);
      range.setEnd(node, offset + character.length);
      offset += character.length;
      var charRects = range.getClientRects();
      var charRect = null;
      for (var q = 0; q < charRects.length; q += 1) {
        if (charRects[q].width > 0.05 && charRects[q].height > 0.05) {
          charRect = charRects[q];
          break;
        }
      }
      if (!charRect) {
        if (character === "\n") flush();
        continue;
      }
      var space = /\s/.test(character);
      if (collapsing && space && segment && /\s$/.test(segment.text)) continue;
      var centerY = (charRect.top + charRect.bottom) / 2;
      var sameLine =
        segment &&
        Math.abs(centerY - (segment.top + segment.bottom) / 2) <=
          Math.max(2, Math.min(charRect.height, segment.bottom - segment.top) * 0.35);
      if (sameLine) {
        segment.text += collapsing && space ? " " : character;
        segment.left = Math.min(segment.left, charRect.left);
        segment.top = Math.min(segment.top, charRect.top);
        segment.right = Math.max(segment.right, charRect.right);
        segment.bottom = Math.max(segment.bottom, charRect.bottom);
      } else {
        flush();
        segment = {
          text: collapsing && space ? " " : character,
          left: charRect.left,
          top: charRect.top,
          right: charRect.right,
          bottom: charRect.bottom
        };
      }
    }
    flush();
  }

  var imagesSeen = 0;

  function recordImage(element, kind) {
    var rect = element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    var cs = getComputedStyle(element);
    if (cs.display === "none" || cs.visibility === "hidden") return;
    if (kind === "img") {
      if (!element.complete || !element.naturalWidth) return;
    }
    var left = rect.left + window.scrollX;
    var top = rect.top + window.scrollY;
    var right = left + rect.width;
    var bottom = top + rect.height;
    var alt =
      element.getAttribute("alt") ||
      element.getAttribute("aria-label") ||
      (kind === "svg" && element.querySelector("title") ? element.querySelector("title").textContent : "") ||
      "";
    var order = orderCounter;
    orderCounter += 1;
    imagesSeen += 1;
    for (var p = 0; p < pages.length; p += 1) {
      var page = pages[p];
      var ix = Math.max(left, page.x);
      var iy = Math.max(top, page.y);
      var ir = Math.min(right, page.x + page.w);
      var ib = Math.min(bottom, page.y + page.h);
      if (ir - ix >= 4 && ib - iy >= 4) {
        out.images.push({
          page: p,
          order: order,
          x: round2(ix - page.x),
          y: round2(iy - page.y),
          w: round2(ir - ix),
          h: round2(ib - iy),
          name: String(alt || "").slice(0, 160),
          kind: kind
        });
      }
    }
  }

  function walk(element, block) {
    if (!element || element.nodeType !== 1) return;
    if (element.namespaceURI !== XHTML) {
      if (element.namespaceURI === SVG_NS && element.tagName.toLowerCase() === "svg") {
        recordImage(element, "svg");
      }
      return;
    }
    var tag = element.tagName;
    if (SKIP[tag]) return;
    if (tag === "IMG" || tag === "CANVAS") {
      recordImage(element, tag.toLowerCase());
      return;
    }
    var cs = getComputedStyle(element);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return;
    if (cs.display !== "inline" && cs.display !== "contents") block = element;

    var children = element.childNodes;
    for (var i = 0; i < children.length; i += 1) {
      var child = children[i];
      if (child.nodeType === 3) addText(child, block);
      else if (child.nodeType === 1) walk(child, block);
    }
  }

  function findPage(x, y) {
    for (var i = 0; i < pages.length; i += 1) {
      var p = pages[i];
      if (x >= p.x - 1 && x <= p.x + p.w + 1 && y >= p.y - 1 && y <= p.y + p.h + 1) {
        return i;
      }
    }
    return -1;
  }

  function trimFragments(list) {
    var start = 0;
    while (start < list.length) {
      var head = list[start];
      var headText = head.text.replace(/^\s+/, "");
      if (headText.length) {
        head.text = headText;
        break;
      }
      start += 1;
    }
    list = list.slice(start);
    while (list.length) {
      var tail = list[list.length - 1];
      var tailText = tail.text.replace(/\s+$/, "");
      if (tailText.length) {
        tail.text = tailText;
        break;
      }
      list.pop();
    }
    return list;
  }

  function sameStyle(a, b) {
    return (
      a.font === b.font && a.ea === b.ea && a.size === b.size && a.weight === b.weight &&
      a.italic === b.italic && a.color[0] === b.color[0] && a.color[1] === b.color[1] &&
      a.color[2] === b.color[2] && a.alpha === b.alpha && a.underline === b.underline &&
      a.strike === b.strike && a.spacing === b.spacing && a.valign === b.valign
    );
  }

  try {
    if (document.body) walk(document.body, document.body);

    blocks.forEach(function (fragments) {
      var lines = [];
      fragments.sort(function (a, b) {
        return (a.top + a.bottom) / 2 - (b.top + b.bottom) / 2 || a.left - b.left;
      });

      for (var i = 0; i < fragments.length; i += 1) {
        var fragment = fragments[i];
        var best = -1;
        var bestRatio = 0;
        for (var l = 0; l < lines.length; l += 1) {
          var line = lines[l];
          var overlap = Math.min(line.bottom, fragment.bottom) - Math.max(line.top, fragment.top);
          var minHeight = Math.min(line.bottom - line.top, fragment.bottom - fragment.top);
          var ratio = minHeight > 0 ? overlap / minHeight : 0;
          if (ratio > bestRatio) {
            bestRatio = ratio;
            best = l;
          }
        }
        if (best >= 0 && bestRatio >= 0.35) {
          var target = lines[best];
          target.frags.push(fragment);
          target.top = Math.min(target.top, fragment.top);
          target.bottom = Math.max(target.bottom, fragment.bottom);
          target.left = Math.min(target.left, fragment.left);
          target.right = Math.max(target.right, fragment.right);
          target.order = Math.min(target.order, fragment.order);
        } else {
          lines.push({
            top: fragment.top,
            bottom: fragment.bottom,
            left: fragment.left,
            right: fragment.right,
            order: fragment.order,
            frags: [fragment]
          });
        }
      }

      for (var n = 0; n < lines.length; n += 1) {
        var candidate = lines[n];
        var ordered = candidate.frags.slice().sort(function (a, b) {
          return a.left - b.left;
        });
        ordered = trimFragments(ordered);
        if (!ordered.length) continue;
        var text = "";
        for (var t = 0; t < ordered.length; t += 1) text += ordered[t].text;
        if (!text.trim()) continue;

        var left = Infinity;
        var top = Infinity;
        var right = -Infinity;
        var bottom = -Infinity;
        for (var b = 0; b < ordered.length; b += 1) {
          left = Math.min(left, ordered[b].left);
          top = Math.min(top, ordered[b].top);
          right = Math.max(right, ordered[b].right);
          bottom = Math.max(bottom, ordered[b].bottom);
        }
        var pageIndex = findPage((left + right) / 2, (top + bottom) / 2);
        if (pageIndex < 0) {
          out.stats.skippedLines += 1;
          continue;
        }
        var page = pages[pageIndex];

        var runs = [];
        for (var r = 0; r < ordered.length; r += 1) {
          var frag = ordered[r];
          var previous = runs.length ? runs[runs.length - 1] : null;
          if (previous && sameStyle(previous.style, frag.style)) {
            previous.text += frag.text;
          } else {
            runs.push({ text: frag.text, style: frag.style });
          }
        }

        var packed = [];
        for (var k = 0; k < runs.length; k += 1) {
          var item = runs[k];
          var source = item.style;
          packed.push({
            text: item.text,
            font: source.font,
            ea: source.ea,
            size: round2(source.size),
            weight: source.weight,
            italic: source.italic,
            color: source.color,
            alpha: Math.round(source.alpha * 1000) / 1000,
            underline: source.underline,
            strike: source.strike,
            spacing: round2(source.spacing),
            valign: source.valign
          });
        }

        out.lines.push({
          page: pageIndex,
          order: candidate.order,
          x: round2(left - page.x),
          y: round2(top - page.y),
          w: round2(right - left),
          h: round2(bottom - top),
          text: text,
          runs: packed
        });
      }
    });

    out.lines.sort(function (a, b) {
      return a.order - b.order || a.page - b.page || a.y - b.y || a.x - b.x;
    });
    out.stats.imageElements = imagesSeen;
  } catch (error) {
    out.error = String(error && error.stack ? error.stack : error);
  }

  return JSON.stringify(out);
})();
