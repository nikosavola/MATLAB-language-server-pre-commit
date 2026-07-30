function lintFiles(varargin)
%LINTFILES Report MATLAB Code Analyzer issues for CI.
%   lintFiles() checks all .m files under the current folder.
%   lintFiles(file1, file2, ...) checks only the given files.
%
%   Meant to run in GitHub Actions via matlab-actions/run-command, not through
%   prek/pre-commit: MATLAB's free public-project batch licensing only covers
%   MATLAB started by the official matlab-actions/* actions, not the separate
%   MATLAB process the language server launches for the local pre-commit
%   hooks. This script uses codeIssues instead of the language server, so it
%   can run under that batch license. Requires MATLAB R2022b or later.
%
%   Covers the matlab-diagnostics and matlab-quickfix hooks. There is no
%   batch-mode equivalent of matlab-format: MATLAB's document formatter is
%   only exposed through the language server, so formatting stays local-only.

    files = string(varargin);
    if isempty(files)
        found = dir(fullfile(pwd, '**', '*.m'));
        files = string(fullfile({found.folder}, {found.name}));
    end

    if isempty(files)
        disp('No files to check.');
        return
    end

    issues = codeIssues(files).Issues;

    for i = 1:height(issues)
        row = issues(i, :);
        severity = char(row.Severity);
        severity(1) = upper(severity(1));
        fixNote = "";
        if row.Fixability == "auto"
            fixNote = " (fix available)";
        end
        fprintf('%s:%d:%d: %s: %s%s\n', row.Location, row.LineStart, row.ColumnStart, severity, row.Description, fixNote);
    end

    if height(issues) > 0
        exit(1);
    end
end
