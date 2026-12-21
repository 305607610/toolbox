(function () {
  var out = {
    slides: [],
    page: null,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    title: document.title || ""
  };

  function visible(el) {
    var rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    var style = getComputedStyle(el);
    return (
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      style.visibility !== "collapse"
    );
  }

  function topLevel(list) {
    return list.filter(function (el) {
      for (var i = 0; i < list.length; i += 1) {
        if (list[i] !== el && list[i].contains(el)) return false;
      }
      return true;
    });
  }

  try {
    var selector =
      ".slide, .page, .ppt-slide, .pptx-slide, [data-slide], .slides > section, section.slide";
    var matched = Array.prototype.slice
      .call(document.querySelectorAll(selector))
      .filter(visible);
    matched = topLevel(matched);

    if (matched.length === 0) {
      // Custom class names are common. Screen CSS still exposes a computed
      // break-after value on elements that will start a printed page, so use
      // that as a fallback when no well-known slide class exists.
      var candidates = document.querySelectorAll("body *");
      var breaks = [];
      for (var i = 0; i < candidates.length; i += 1) {
        var el = candidates[i];
        if (!visible(el)) continue;
        var style = getComputedStyle(el);
        if (
          style.breakAfter === "page" ||
          style.pageBreakAfter === "always"
        ) {
          breaks.push(el);
        }
      }
      matched = topLevel(breaks);
    }

    out.slides = matched.map(function (el) {
      var rect = el.getBoundingClientRect();
      return {
        x: rect.left + window.scrollX,
        y: rect.top + window.scrollY,
        w: rect.width,
        h: rect.height
      };
    });
  } catch (error) {
    out.slides = [];
  }

  function parsePageSize() {
    try {
      var sizes = [];
      var scan = function (rules) {
        if (!rules) return;
        for (var i = 0; i < rules.length; i += 1) {
          var rule = rules[i];
          if (!rule) continue;
          if (
            typeof CSSPageRule !== "undefined" &&
            rule instanceof CSSPageRule
          ) {
            var value = "";
            try {
              value = (rule.style && rule.style.getPropertyValue("size")) || "";
            } catch (error) {}
            if (String(value).trim()) sizes.push(String(value).trim());
          }
          if (rule.cssRules && rule.cssRules.length) scan(rule.cssRules);
        }
      };
      var sheets = Array.prototype.slice.call(document.styleSheets || []);
      for (var s = 0; s < sheets.length; s += 1) {
        try {
          scan(sheets[s].cssRules);
        } catch (error) {}
      }
      if (!sizes.length) return null;

      var raw = sizes[sizes.length - 1].toLowerCase();
      var tokens = raw.split(/\s+/);
      var named = {
        a3: [297, 420],
        a4: [210, 297],
        a5: [148, 210],
        b4: [250, 353],
        b5: [176, 250],
        letter: [215.9, 279.4],
        legal: [215.9, 355.6],
        ledger: [279.4, 431.8],
        tabloid: [279.4, 431.8]
      };
      var landscape = tokens.indexOf("landscape") >= 0;
      var portrait = tokens.indexOf("portrait") >= 0;

      var probe = document.createElement("div");
      probe.style.cssText =
        "position:absolute;visibility:hidden;pointer-events:none;height:0;top:-9999px;left:-9999px;";
      document.body.appendChild(probe);

      var toPx = function (token) {
        if (!/^[0-9.]+(px|mm|cm|in|pt|pc|q)?$/.test(token)) return null;
        probe.style.width = token;
        var px = probe.getBoundingClientRect().width;
        return px > 0 ? px : null;
      };

      var lengths = [];
      var dims = null;
      for (var t = 0; t < tokens.length; t += 1) {
        var token = tokens[t];
        if (named[token]) {
          dims = [named[token][0] * 96 / 25.4, named[token][1] * 96 / 25.4];
        } else if (token !== "landscape" && token !== "portrait" && token !== "auto") {
          var px = toPx(token);
          if (px) lengths.push(px);
        }
      }
      probe.remove();

      var width = null;
      var height = null;
      if (lengths.length >= 2) {
        width = lengths[0];
        height = lengths[1];
      } else if (lengths.length === 1) {
        width = lengths[0];
        height = lengths[0];
      } else if (dims) {
        width = dims[0];
        height = dims[1];
      }
      if (!width || !height) return null;
      if (landscape && width < height) {
        var tmp = width;
        width = height;
        height = tmp;
      } else if (portrait && width > height) {
        var tmp2 = width;
        width = height;
        height = tmp2;
      }
      return { w: width, h: height };
    } catch (error) {
      return null;
    }
  }

  out.page = parsePageSize();
  return JSON.stringify(out);
})();
