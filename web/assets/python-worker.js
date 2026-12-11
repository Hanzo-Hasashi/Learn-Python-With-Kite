"use strict";

var MAX_OUTPUT = 20000;
var MAX_CODE = 22000;
var pyodidePromise = null;

function appendOutput(current, value) {
  if (current.length >= MAX_OUTPUT) return current;
  var remaining = MAX_OUTPUT - current.length;
  var marker = "\n[Output truncated]";
  if (value.length > remaining) {
    return current + value.slice(0, Math.max(0, remaining - marker.length)) + marker;
  }
  return current + value;
}

function formatResult(result) {
  return {
    stdout: result.stdout,
    stderr: result.stderr,
    error: result.error
  };
}

function loadPythonRuntime() {
  if (!pyodidePromise) {
    pyodidePromise = Promise.resolve().then(function () {
      self.importScripts("/pyodide/pyodide.js");
      return self.loadPyodide({
        indexURL: new URL("/pyodide/", self.location.origin).href
      });
    }).catch(function (error) {
      pyodidePromise = null;
      throw error;
    });
  }
  return pyodidePromise;
}

self.onmessage = async function (event) {
  var codes = event.data && event.data.codes;
  if (!Array.isArray(codes) || !codes.length || codes.length > 10 ||
      codes.some(function (code) { return typeof code !== "string" || code.length > MAX_CODE; })) {
    self.postMessage({ error: "The submitted Python code could not be run." });
    return;
  }

  try {
    if (!pyodidePromise) self.postMessage({ phase: "loading" });
    var pyodide = await loadPythonRuntime();
    self.postMessage({ phase: "running" });
    var results = [];

    for (var code of codes) {
      var stdout = "";
      var stderr = "";
      pyodide.setStdout({ batched: function (line) { stdout = appendOutput(stdout, line + "\n"); } });
      pyodide.setStderr({ batched: function (line) { stderr = appendOutput(stderr, line + "\n"); } });
      var globals = pyodide.toPy({});
      var error = null;
      try {
        await pyodide.runPythonAsync(code, { globals: globals });
      } catch (exception) {
        error = String(exception).slice(0, 2000);
      } finally {
        globals.destroy();
      }
      results.push(formatResult({ stdout: stdout, stderr: stderr, error: error }));
    }

    self.postMessage({ results: results });
  } catch (exception) {
    self.postMessage({ error: "The browser Python runtime could not be started." });
  }
};
