#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${INITX_ENV_TOKEN:?请设置 INITX_ENV_TOKEN}"
: "${GITHUB_RUN_ID:?缺少 Actions 运行编号}"
if [[ -e .state ]]; then
  echo '工作区已存在运行状态，请使用全新工作目录' >&2
  exit 1
fi
mkdir .state
trap 'rm -rf -- .state' EXIT
ix=node_modules/.bin/ix
stage=prepare
for ((i=0; i<10; i++)); do
  echo "执行阶段 $stage"
  task=(env -u INITX_ENV_TOKEN node scripts/job.ts "$stage")
  case "$stage" in
    prepare|save|reserve|rejected|settle)
      "$ix" -y env run draft-flow-data --config initx-env.config.ts -- "${task[@]}" ;;
    write)
      "$ix" -y env run ai --config initx-env.config.ts -- "${task[@]}" ;;
    check|upload|deliver|recover|resume|confirm-empty)
      "$ix" -y env run draft-flow-ssh --config initx-env.config.ts -- \
        "$ix" -y env run wechat-imba97 --config initx-env.config.ts -- "${task[@]}" ;;
    done)
      if [[ -f .state/release-run.json ]]; then
        run=$(node -p "require('./.state/release-run.json')")
        [[ "$run" =~ ^[0-9]+$ ]] || exit 1
        echo "release_run=$run" >> "$GITHUB_OUTPUT"
      elif [[ -f .state/release.json ]]; then
        cp .state/release.json "${RUNNER_TEMP}/draft-flow-release.json"
        echo "release=true" >> "$GITHUB_OUTPUT"
      fi
      exit 0 ;;
    blocked) echo '审核未通过或微信投递未核实，已停止' >&2; exit 1 ;;
    *) exit 1 ;;
  esac
  stage=$(cat .state/next)
done
exit 1
