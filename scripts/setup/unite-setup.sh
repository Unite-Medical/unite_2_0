#!/usr/bin/env bash

set -o pipefail

NODE_MAJOR_DEFAULT=24
GUM_VERSION=0.17.0
GH_VERSION=2.103.3
NVM_VERSION=0.40.8
GUM_REPOSITORY=charmbracelet/gum
GH_REPOSITORY=cli/cli
UNITE_REPOSITORY=Unite-Medical/unite_2_0
VERCEL_PROJECT_ID=prj_PL5BOZooLBtLiPQlrn34SyC0MRKS
VERCEL_ORG_ID=team_0cCbU6aEuKn7U9erXTQl8VBD

YES=0
DOCTOR=0
NO_GUI=0
DIR_OVERRIDE=
REPOS_OVERRIDE=
WITH_OVERRIDE=
GUI_ENABLED=0
LOG_FILE=
TEMP_DIR=
OS_NAME=
OS_KIND=
ARCH_NAME=
IS_WSL=0
GITHUB_LOGIN=
GITHUB_NAME=
GITHUB_EMAIL=
GITHUB_ACCESS=unknown
REPO_BASE_DIR=${UNITE_SETUP_DIR:-"$HOME/Unite"}
UI_SELECTION=
STEP_WARNING=0
FAILED_STEP_INDEX=
STEP_STATUS=()
REPO_NAMES=()
REPO_PATHS=()
REPO_BRANCHES=()
REPO_STATES=()
REPO_READY=()
OPTIONAL_TOOLS=()
REPO_CHOICE_NAMES=()
REPO_ROOT_REUSE=0
UNITE_NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [ "$UNITE_NVM_DIR" != "$HOME/.nvm" ]; then
  case "$UNITE_NVM_DIR" in
    /*) ;;
    *) UNITE_NVM_DIR="$PWD/$UNITE_NVM_DIR" ;;
  esac
fi
SUMMARY_TEXT=

print_help() {
  cat <<'EOF'
Unite developer setup

Usage:
  bash scripts/setup/unite-setup.sh [options]

Options:
  --help              Show this help
  --yes               Use defaults without prompts; optional tools are skipped
  --dir <path>        Clone repositories under this folder
  --repos a,b         Clone only these Unite-Medical repositories
  --with vercel,codex Select optional tools to install
  --doctor            Check this machine without installing or changing anything
  --no-gui            Use plain terminal prompts instead of gum

The default repository folder is ~/Unite. Set UNITE_SETUP_DIR to override it.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --help|-h)
      print_help
      exit 0
      ;;
    --yes)
      YES=1
      ;;
    --doctor)
      DOCTOR=1
      ;;
    --no-gui)
      NO_GUI=1
      ;;
    --dir)
      shift
      if [ "$#" -eq 0 ]; then
        printf '%s\n' '--dir requires a path.' >&2
        exit 2
      fi
      DIR_OVERRIDE=$1
      ;;
    --repos)
      shift
      if [ "$#" -eq 0 ]; then
        printf '%s\n' '--repos requires a comma-separated list.' >&2
        exit 2
      fi
      REPOS_OVERRIDE=$1
      ;;
    --with)
      shift
      if [ "$#" -eq 0 ]; then
        printf '%s\n' '--with requires a comma-separated list.' >&2
        exit 2
      fi
      WITH_OVERRIDE=$1
      ;;
    *)
      printf 'Unknown option: %s\n' "$1" >&2
      print_help >&2
      exit 2
      ;;
  esac
  shift
done

OS_NAME=$(uname -s 2>/dev/null || printf 'unknown')
case "$OS_NAME" in
  Darwin)
    OS_KIND=macos
    ;;
  Linux)
    OS_KIND=linux
    if [ -r /proc/version ] && grep -qi microsoft /proc/version 2>/dev/null; then
      IS_WSL=1
    fi
    ;;
  MINGW*|MSYS*|CYGWIN*|*_NT-*)
    printf '%s\n' 'Git Bash, MSYS, and Cygwin are not supported. Use WSL.'
    exit 1
    ;;
  *)
    printf 'Unsupported operating system: %s. Use macOS or Linux (including WSL).\n' "$OS_NAME" >&2
    exit 1
    ;;
esac

case "$(uname -m 2>/dev/null || printf 'unknown')" in
  arm64|aarch64)
    ARCH_NAME=arm64
    ;;
  x86_64|amd64)
    ARCH_NAME=x86_64
    ;;
  *)
    ARCH_NAME=unknown
    ;;
esac

UNITE_HOME="$HOME/.unite"
BIN_DIR="$UNITE_HOME/bin"
LOG_DIR="$UNITE_HOME/logs"
TEMP_ROOT="${TMPDIR:-/tmp}"
TEMP_ROOT=${TEMP_ROOT%/}
if [ -z "$TEMP_ROOT" ]; then
  TEMP_ROOT=/tmp
fi
SCRIPT_FILE=${BASH_SOURCE[0]-}
SCRIPT_DIR=$PWD
if [ -n "$SCRIPT_FILE" ] && [ -f "$SCRIPT_FILE" ]; then
  SCRIPT_DIR=$(cd "$(dirname "$SCRIPT_FILE")" 2>/dev/null && pwd)
fi
REPO_ROOT=
if [ -f "$PWD/.nvmrc" ]; then
  REPO_ROOT=$PWD
elif [ -f "$SCRIPT_DIR/../../.nvmrc" ]; then
  REPO_ROOT=$(cd "$SCRIPT_DIR/../.." 2>/dev/null && pwd)
fi

COLOR_ENABLED=0
if [ -t 1 ] && [ "${NO_COLOR+x}" != x ]; then
  COLOR_ENABLED=1
fi
NO_COLOR_ENABLED=0
if [ "${NO_COLOR+x}" = x ]; then
  NO_COLOR_ENABLED=1
fi
TRUECOLOR_ENABLED=0
case "${COLORTERM-}" in
  truecolor|24bit)
    TRUECOLOR_ENABLED=1
    ;;
esac
DARK_TERMINAL=1
case "${COLORFGBG-}" in
  *';15'|*';14'|*';13'|*';12'|*';11'|*';10'|*';9'|*';8')
    DARK_TERMINAL=0
    ;;
esac
if [ "$NO_COLOR_ENABLED" -eq 1 ]; then
  COLOR_ENABLED=0
  TRUECOLOR_ENABLED=0
fi
if [ "$DARK_TERMINAL" -eq 1 ]; then
  UI_ACCENT_HEX='#3FA68A'
  UI_WORDMARK_HEX='#9AA0B4'
  ansi_green_code=78
  ansi_slate_code=248
else
  UI_ACCENT_HEX='#1D5C4D'
  UI_WORDMARK_HEX='#4B4F5E'
  ansi_green_code=23
  ansi_slate_code=239
fi

ansi_reset=
ansi_green=
ansi_yellow=
ansi_red=
ansi_dim=
ansi_slate=
ansi_muted=
ansi_bold=
if [ "$COLOR_ENABLED" -eq 1 ]; then
  ansi_reset=$(printf '\033[0m')
  if [ "$TRUECOLOR_ENABLED" -eq 1 ]; then
    if [ "$DARK_TERMINAL" -eq 1 ]; then
      ansi_green=$(printf '\033[38;2;63;166;138m')
      ansi_slate=$(printf '\033[38;2;154;160;180m')
      ansi_muted=$(printf '\033[38;2;127;134;146m')
    else
      ansi_green=$(printf '\033[38;2;29;92;77m')
      ansi_slate=$(printf '\033[38;2;75;79;94m')
      ansi_muted=$(printf '\033[38;2;102;107;119m')
    fi
  else
    ansi_green=$(printf '\033[38;5;%sm' "$ansi_green_code")
    ansi_slate=$(printf '\033[38;5;%sm' "$ansi_slate_code")
    if [ "$DARK_TERMINAL" -eq 1 ]; then
      ansi_muted=$(printf '\033[38;5;244m')
    else
      ansi_muted=$(printf '\033[38;5;240m')
    fi
  fi
  ansi_yellow=$(printf '\033[38;5;214m')
  ansi_red=$(printf '\033[38;5;196m')
  ansi_dim=$(printf '\033[2m')
  ansi_bold=$(printf '\033[1m')
fi

configure_unicode_locale() {
  local current_locale
  local available_locale
  current_locale=${LC_ALL:-${LC_CTYPE:-${LANG:-}}}
  case "$current_locale" in
    *[Uu][Tt][Ff]*8*)
      return 0
      ;;
  esac
  if [ -n "${LC_ALL-}" ] || ! command -v locale >/dev/null 2>&1; then
    return 1
  fi
  available_locale=$(locale -a 2>/dev/null | awk 'tolower($0) ~ /utf-?8/ {print; exit}')
  if [ -n "$available_locale" ]; then
    LC_CTYPE=$available_locale
    export LC_CTYPE
    return 0
  fi
  return 1
}
configure_unicode_locale || true

log_message() {
  [ -n "$LOG_FILE" ] || return 0
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$1" >> "$LOG_FILE"
}

run_logged() {
  local command_name=$1
  shift
  log_message "Running $command_name."
  "$@" >> "$LOG_FILE" 2>&1
}

ui_ok() {
  if [ "$COLOR_ENABLED" -eq 1 ]; then
    printf '%s✓%s %s\n' "$ansi_green" "$ansi_reset" "$1"
  else
    printf '✓ %s\n' "$1"
  fi
}

ui_warn() {
  if [ "$COLOR_ENABLED" -eq 1 ]; then
    printf '%s!%s %s\n' "$ansi_yellow" "$ansi_reset" "$1"
  else
    printf '! %s\n' "$1"
  fi
}

ui_fail() {
  if [ "$COLOR_ENABLED" -eq 1 ]; then
    printf '%s✗%s %s\n' "$ansi_red" "$ansi_reset" "$1" >&2
  else
    printf '✗ %s\n' "$1" >&2
  fi
}

ui_stopped() {
  printf '%s\n' 'Setup stopped. Run it again anytime; finished steps are skipped.'
}

ui_step() {
  local number=$1
  local title=$2
  if [ "$GUI_ENABLED" -eq 1 ]; then
    gum style --bold --foreground "$UI_ACCENT_HEX" "[$number/8] $title"
  else
    printf '\n[%s/8] %s\n' "$number" "$title"
  fi
}

ui_dim() {
  if [ "$COLOR_ENABLED" -eq 1 ]; then
    printf '%s%s%s' "$ansi_dim" "$1" "$ansi_reset"
  else
    printf '%s' "$1"
  fi
}

ui_box() {
  local content=$1
  local line
  local box_line
  local visible_length
  local padding
  if [ "$GUI_ENABLED" -eq 1 ]; then
    gum style --border rounded --border-foreground "$UI_ACCENT_HEX" --padding '1 2' --width 76 "$content"
    return
  fi

  box_line=$(printf '%74s' '' | sed 's/ /─/g')
  if [ "$COLOR_ENABLED" -eq 1 ]; then
    printf '%s╭%s╮%s\n' "$ansi_green" "$box_line" "$ansi_reset"
  else
    printf '╭%s╮\n' "$box_line"
  fi
  if [ "$COLOR_ENABLED" -eq 1 ]; then
    printf '%s│%s\n' "$ansi_green" "$ansi_reset"
  else
    printf '│\n'
  fi
  while IFS= read -r line; do
    visible_length=$(printf '%s' "$line" | awk '{gsub(/\033\[[0-9;]*m/, ""); printf "%s", $0}' | wc -m | tr -d '[:space:]')
    padding=$((70 - visible_length))
    if [ "$padding" -lt 0 ]; then padding=0; fi
    if [ "$COLOR_ENABLED" -eq 1 ]; then
      printf '%s│%s  %s%*s%s  │%s\n' "$ansi_green" "$ansi_reset" "$line" "$padding" '' "$ansi_green" "$ansi_reset"
    else
      printf '│  %s%*s  │\n' "$line" "$padding" ''
    fi
  done <<EOF
$content
EOF
  if [ "$COLOR_ENABLED" -eq 1 ]; then
    printf '%s│%s\n' "$ansi_green" "$ansi_reset"
  else
    printf '│\n'
  fi
  if [ "$COLOR_ENABLED" -eq 1 ]; then
    printf '%s╰%s╯%s\n' "$ansi_green" "$box_line" "$ansi_reset"
  else
    printf '╰%s╯\n' "$box_line"
  fi
}

gradient_color() {
  local column=$1
  local offset
  local length
  local red
  local green
  local blue
  if [ "$TRUECOLOR_ENABLED" -eq 1 ]; then
    if [ "$column" -le 14 ]; then
      offset=$column
      length=14
      red=$((232 - (44 * offset / length)))
      green=$((69 - (49 * offset / length)))
      blue=$((44 + (63 * offset / length)))
    else
      offset=$((column - 14))
      length=13
      red=$((188 - (46 * offset / length)))
      green=$((20 + (6 * offset / length)))
      blue=$((107 + (49 * offset / length)))
    fi
    printf '\033[38;2;%s;%s;%sm' "$red" "$green" "$blue"
    return
  fi

  case "$((column * 5 / 28))" in
    0) printf '\033[38;5;202m' ;;
    1) printf '\033[38;5;196m' ;;
    2) printf '\033[38;5;161m' ;;
    3) printf '\033[38;5;163m' ;;
    *) printf '\033[38;5;127m' ;;
  esac
}

ui_header() {
  local row
  local column
  local pixel
  local line_number
  local use_color=0
  local unicode_cells=1
  local welcome_content
  local -a logo_rows
  logo_rows=(
    '           ▄███▄▄  ▄█████▄  '
    '         ▄███▀▀██████▀▀▀███ '
    '        ▄██▀    ▀███     ███'
    '        ███      ███     ███'
    '██▄     ███      ███     ███'
    '███     ███                 '
    '███     ███                 '
    ' ███▄▄▄███▀                 '
    '  ▀▀████▀                   '
  )
  if [ "$COLOR_ENABLED" -eq 1 ]; then
    use_color=1
  fi
  pixel=${logo_rows[0]:11:1}
  if [ "$pixel" != '▄' ]; then
    unicode_cells=0
  fi

  printf '\n'
  line_number=0
  for row in "${logo_rows[@]}"; do
    if [ "$unicode_cells" -eq 1 ]; then
      column=0
      while [ "$column" -lt 28 ]; do
        pixel=${row:$column:1}
        if [ "$pixel" != ' ' ] && [ "$use_color" -eq 1 ]; then
          printf '%s%s%s' "$(gradient_color "$column")" "$pixel" "$ansi_reset"
        else
          printf '%s' "$pixel"
        fi
        column=$((column + 1))
      done
    else
      printf '%s' "$row"
    fi

    case "$line_number" in
      4)
        printf '   %s%sUnite%s%s Medical®%s\n' "$ansi_slate" "$ansi_bold" "$ansi_reset" "$ansi_slate" "$ansi_reset"
        ;;
      5)
        printf '   %s%sDeveloper setup%s\n' "$ansi_dim" "$ansi_slate" "$ansi_reset"
        ;;
      *)
        printf '\n'
        ;;
    esac
    line_number=$((line_number + 1))
  done

  welcome_content="This sets up your machine for Unite:
$(ui_dim 'System tools — git, curl, Xcode tools')
$(ui_dim 'GitHub CLI — gh, checksum-verified')
$(ui_dim 'GitHub sign-in — browser login, git credentials')
$(ui_dim 'Git identity — name and email for commits')
$(ui_dim 'Node.js 24 — via nvm')
$(ui_dim 'Repositories — clone or update under ~/Unite')
$(ui_dim 'Dependencies — npm packages and local stubs')
$(ui_dim 'Optional tools — Vercel (staging), Codex')"
  ui_box "$welcome_content"
}

ui_confirm() {
  local prompt=$1
  local default=${2:-no}
  local answer
  if [ "$YES" -eq 1 ]; then
    [ "$default" = yes ]
    return $?
  fi
  if [ "$GUI_ENABLED" -eq 1 ]; then
    if [ "$default" = yes ]; then
      gum confirm --default \
        --selected.background '#BC146B' --selected.foreground '#FFFFFF' \
        --unselected.background '237' --unselected.foreground '252' \
        --prompt.foreground "$UI_WORDMARK_HEX" "$prompt"
    else
      gum confirm \
        --selected.background '#BC146B' --selected.foreground '#FFFFFF' \
        --unselected.background '237' --unselected.foreground '252' \
        --prompt.foreground "$UI_WORDMARK_HEX" "$prompt"
    fi
    return $?
  fi
  if [ "$default" = yes ]; then
    printf '%s [Y/n] ' "$prompt"
  else
    printf '%s [y/N] ' "$prompt"
  fi
  if [ ! -t 0 ]; then
    printf '\n'
    [ "$default" = yes ]
    return $?
  fi
  IFS= read -r answer || answer=
  case "$answer" in
    y|Y|yes|YES|Yes)
      return 0
      ;;
    n|N|no|NO|No)
      return 1
      ;;
    *)
      [ "$default" = yes ]
      return $?
      ;;
  esac
}

ui_input() {
  local prompt=$1
  local default=${2-}
  local answer
  if [ "$YES" -eq 1 ]; then
    UI_SELECTION=$default
    return 0
  fi
  if [ "$GUI_ENABLED" -eq 1 ]; then
    UI_SELECTION=$(gum input --prompt "$prompt " --prompt.foreground '#BC146B' \
      --cursor.foreground '#BC146B' --value "$default" --width 68)
    return $?
  fi
  if [ -n "$default" ]; then
    printf '%s [%s]: ' "$prompt" "$default"
  else
    printf '%s: ' "$prompt"
  fi
  if [ ! -t 0 ]; then
    printf '\n'
    UI_SELECTION=$default
    return 0
  fi
  IFS= read -r answer || answer=
  if [ -n "$answer" ]; then
    UI_SELECTION=$answer
  else
    UI_SELECTION=$default
  fi
}

ui_choose_multi() {
  local prompt=$1
  local selected_default=${2-}
  shift 2
  local item
  local choice
  local default_answer
  local -a items
  local -a gum_args
  items=("$@")
  UI_SELECTION=
  if [ "$YES" -eq 1 ]; then
    for item in "${items[@]}"; do
      if [ "$item" = "$selected_default" ]; then
        UI_SELECTION=$item
        break
      fi
    done
    return 0
  fi
  if [ "$GUI_ENABLED" -eq 1 ]; then
    gum_args=(choose --no-limit --header "$prompt" --cursor.foreground '#BC146B'
      --selected.foreground "$UI_ACCENT_HEX")
    if [ -n "$selected_default" ]; then
      gum_args+=(--selected "$selected_default")
    fi
    for item in "${items[@]}"; do
      gum_args+=("$item")
    done
    UI_SELECTION=$(gum "${gum_args[@]}")
    return $?
  fi

  printf '%s\n' "$prompt"
  for item in "${items[@]}"; do
    if [ "$item" = "$selected_default" ]; then
      default_answer=yes
    else
      default_answer=no
    fi
    if ui_confirm "Include $item?" "$default_answer"; then
      if [ -n "$UI_SELECTION" ]; then
        UI_SELECTION="$UI_SELECTION
$item"
      else
        UI_SELECTION=$item
      fi
    fi
  done
  choice=$UI_SELECTION
  UI_SELECTION=$choice
}

ui_spin() {
  local title=$1
  shift
  local result
  local function_type
  local marker
  local worker_pid
  function_type=$(type -t "$1" 2>/dev/null || true)
  if [ "$GUI_ENABLED" -eq 1 ]; then
    if [ "$function_type" = function ]; then
      marker="$TEMP_DIR/spin-$$.status"
      (
        "$@"
        result=$?
        printf '%s\n' "$result" > "$marker"
        exit "$result"
      ) >> "$LOG_FILE" 2>&1 &
      worker_pid=$!
      gum spin --spinner dot --title "$title" -- \
        bash -c 'while [ ! -f "$1" ]; do sleep 0.1; done' unite-spin "$marker"
      result=$?
      wait "$worker_pid"
      result=$?
      rm -f "$marker"
    else
      SETUP_LOG=$LOG_FILE gum spin --spinner dot --title "$title" -- \
        sh -c '"$@" >> "$SETUP_LOG" 2>&1' sh "$@"
      result=$?
    fi
  else
    printf '  · %s\n' "$title"
    "$@" >> "$LOG_FILE" 2>&1
    result=$?
  fi
  if [ "$result" -ne 0 ]; then
    log_message "Command failed during: $title (exit $result)"
  fi
  return "$result"
}

ui_summary() {
  if [ "$GUI_ENABLED" -eq 1 ]; then
    gum style --border rounded --border-foreground "$UI_ACCENT_HEX" --padding '1 2' --width 76 "$1"
  else
    ui_box "$1"
  fi
}

ui_status_mark() {
  case "$1" in
    ✓)
      if [ "$COLOR_ENABLED" -eq 1 ]; then
        printf '%s✓%s' "$ansi_green" "$ansi_reset"
      else
        printf '✓'
      fi
      ;;
    '–')
      if [ "$COLOR_ENABLED" -eq 1 ]; then
        printf '%s–%s' "$ansi_muted" "$ansi_reset"
      else
        printf '–'
      fi
      ;;
    '!')
      if [ "$COLOR_ENABLED" -eq 1 ]; then
        printf '%s!%s' "$ansi_yellow" "$ansi_reset"
      else
        printf '!'
      fi
      ;;
    *)
      if [ "$COLOR_ENABLED" -eq 1 ]; then
        printf '%s✗%s' "$ansi_red" "$ansi_reset"
      else
        printf '✗'
      fi
      ;;
  esac
}

show_log_tail() {
  if [ -n "$LOG_FILE" ] && [ -f "$LOG_FILE" ]; then
    printf '\n' >&2
    if [ "$GUI_ENABLED" -eq 1 ]; then
      gum style --bold --foreground "$UI_WORDMARK_HEX" 'Last lines of the log:' >&2
    elif [ "$COLOR_ENABLED" -eq 1 ]; then
      printf '%sLast lines of the log:%s\n' "$ansi_bold" "$ansi_reset" >&2
    else
      printf '%s\n' 'Last lines of the log:' >&2
    fi
    tail -n 15 "$LOG_FILE" >&2
  fi
}

init_log() {
  local stamp
  local suffix
  mkdir -p "$BIN_DIR" "$LOG_DIR" || return 1
  stamp=$(date '+%Y%m%d-%H%M%S')
  LOG_FILE="$LOG_DIR/setup-$stamp.log"
  suffix=1
  while [ -e "$LOG_FILE" ]; do
    LOG_FILE="$LOG_DIR/setup-$stamp-$suffix.log"
    suffix=$((suffix + 1))
  done
  if ! (umask 077; set -C; : > "$LOG_FILE") 2>/dev/null; then
    return 1
  fi
  PATH="$BIN_DIR:$PATH"
  export PATH
  log_message "Starting Unite developer setup on $OS_NAME ($ARCH_NAME)"
  if [ "$IS_WSL" -eq 1 ]; then
    log_message 'WSL environment detected.'
  fi
}

make_temp_dir() {
  if [ -z "$TEMP_DIR" ]; then
    TEMP_DIR=$(mktemp -d "$TEMP_ROOT/unite-setup.XXXXXX" 2>>"${LOG_FILE:-/dev/null}") || return 1
  fi
}

cleanup_temp_dir() {
  case "$TEMP_DIR" in
    "$TEMP_ROOT"/unite-setup.*)
      rm -rf "$TEMP_DIR"
      ;;
  esac
  TEMP_DIR=
}

on_stop() {
  ui_stopped
  cleanup_temp_dir
  exit 130
}

sha256_for_file() {
  local file=$1
  if [ "$OS_KIND" = macos ]; then
    shasum -a 256 "$file" 2>>"${LOG_FILE:-/dev/null}" | awk '{print $1}'
  else
    sha256sum "$file" 2>>"${LOG_FILE:-/dev/null}" | awk '{print $1}'
  fi
}

gum_version_matches() {
  local gum_path=$1
  local version_output
  version_output=$("$gum_path" --version 2>/dev/null) || return 1
  case "$version_output" in
    "gum version v$GUM_VERSION"|"gum version v$GUM_VERSION "*|"gum version $GUM_VERSION"|"gum version $GUM_VERSION "*)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

install_gum() {
  local release_url
  local checksum_file
  local expected
  local actual
  local candidate
  local archive_name
  local install_tmp
  if [ -x "$BIN_DIR/gum" ]; then
    if gum_version_matches "$BIN_DIR/gum"; then
      GUI_ENABLED=1
      return 0
    fi
    log_message "Existing $BIN_DIR/gum is not the pinned version; leaving it untouched."
    return 1
  fi
  if [ ! -t 0 ] || [ ! -t 1 ] || [ "$NO_GUI" -eq 1 ]; then
    return 1
  fi
  if ! command -v curl >/dev/null 2>&1 || ! command -v tar >/dev/null 2>&1; then
    log_message 'gum bootstrap deferred until curl and tar are available.'
    return 1
  fi
  if [ "$ARCH_NAME" = unknown ]; then
    log_message "gum is not published for architecture $(uname -m)."
    return 1
  fi
  make_temp_dir || return 1
  case "$OS_KIND" in
    macos) archive_name="gum_${GUM_VERSION}_Darwin_${ARCH_NAME}.tar.gz" ;;
    linux) archive_name="gum_${GUM_VERSION}_Linux_${ARCH_NAME}.tar.gz" ;;
    *) return 1 ;;
  esac
  release_url="https://github.com/$GUM_REPOSITORY/releases/download/v$GUM_VERSION"
  checksum_file="$TEMP_DIR/gum-checksums.txt"
  if ! curl -fsSL "$release_url/$archive_name" -o "$TEMP_DIR/$archive_name" >> "$LOG_FILE" 2>&1 ||
     ! curl -fsSL "$release_url/checksums.txt" -o "$checksum_file" >> "$LOG_FILE" 2>&1; then
    log_message "Could not download pinned gum $GUM_VERSION assets."
    return 1
  fi
  expected=$(awk -v asset="$archive_name" '$2 == asset {print $1}' "$checksum_file")
  actual=$(sha256_for_file "$TEMP_DIR/$archive_name")
  if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then
    log_message "gum checksum did not match checksums.txt for $archive_name."
    return 1
  fi
  mkdir -p "$TEMP_DIR/gum-extract" >> "$LOG_FILE" 2>&1 || return 1
  if ! tar -xzf "$TEMP_DIR/$archive_name" -C "$TEMP_DIR/gum-extract" >> "$LOG_FILE" 2>&1; then
    log_message 'Could not extract the gum archive.'
    return 1
  fi
  candidate=$(find "$TEMP_DIR/gum-extract" -type f -name gum -print | head -n 1)
  if [ -z "$candidate" ]; then
    log_message 'The pinned gum archive did not contain a gum binary.'
    return 1
  fi
  if ! chmod 755 "$candidate" >> "$LOG_FILE" 2>&1; then
    return 1
  fi
  if [ -e "$BIN_DIR/gum" ] || [ -L "$BIN_DIR/gum" ]; then
    log_message "Could not install gum without replacing an existing $BIN_DIR/gum."
    return 1
  fi
  install_tmp="$BIN_DIR/.gum.tmp.$$"
  if ! cp "$candidate" "$install_tmp" >> "$LOG_FILE" 2>&1 ||
     ! chmod 755 "$install_tmp" >> "$LOG_FILE" 2>&1 ||
     ! mv "$install_tmp" "$BIN_DIR/gum" >> "$LOG_FILE" 2>&1; then
    rm -f "$install_tmp" >> "$LOG_FILE" 2>&1
    log_message "Could not install gum without replacing an existing $BIN_DIR/gum."
    return 1
  fi
  PATH="$BIN_DIR:$PATH"
  export PATH
  if gum_version_matches "$BIN_DIR/gum"; then
    GUI_ENABLED=1
    log_message "Installed pinned gum $GUM_VERSION."
    return 0
  fi
  log_message 'The installed gum binary did not report the pinned version.'
  return 1
}

bootstrap_gum() {
  if install_gum; then
    return 0
  fi
  GUI_ENABLED=0
  return 1
}

version_at_least_gh_240() {
  local version=$1
  local major
  local minor
  IFS=. read -r major minor _ <<EOF
$version
EOF
  case "$major:$minor" in
    *[!0-9:]*|:*|*:)
      return 1
      ;;
  esac
  if [ "$major" -gt 2 ]; then
    return 0
  fi
  if [ "$major" -eq 2 ] && [ "$minor" -ge 40 ]; then
    return 0
  fi
  return 1
}

get_gh_version() {
  local line
  line=$(gh --version 2>/dev/null | head -n 1)
  printf '%s\n' "$line" | sed 's/^[^0-9]*//; s/[^0-9.].*$//'
}

install_gh_cli() {
  local gh_arch
  local archive_name
  local checksums_name
  local release_url
  local checksum_file
  local expected
  local actual
  local candidate
  local extract_dir
  local install_tmp
  if [ -n "$(command -v gh 2>/dev/null)" ]; then
    local current_version
    current_version=$(get_gh_version)
    if version_at_least_gh_240 "$current_version"; then
      return 0
    fi
    if [ -e "$BIN_DIR/gh" ] || [ -L "$BIN_DIR/gh" ]; then
      log_message "Existing $BIN_DIR/gh is below version 2.40; leaving it untouched."
      return 1
    fi
  fi
  if [ "$ARCH_NAME" = unknown ]; then
    log_message "GitHub CLI is not published for architecture $(uname -m)."
    return 1
  fi
  if [ "$ARCH_NAME" = arm64 ]; then
    gh_arch=arm64
  else
    gh_arch=amd64
  fi
  case "$OS_KIND" in
    macos) archive_name="gh_${GH_VERSION}_macOS_${gh_arch}.zip" ;;
    linux) archive_name="gh_${GH_VERSION}_linux_${gh_arch}.tar.gz" ;;
    *) return 1 ;;
  esac
  checksums_name="gh_${GH_VERSION}_checksums.txt"
  release_url="https://github.com/$GH_REPOSITORY/releases/download/v$GH_VERSION"
  checksum_file="$TEMP_DIR/gh-checksums.txt"
  if ! curl -fsSL "$release_url/$archive_name" -o "$TEMP_DIR/$archive_name" >> "$LOG_FILE" 2>&1 ||
     ! curl -fsSL "$release_url/$checksums_name" -o "$checksum_file" >> "$LOG_FILE" 2>&1; then
    log_message "Could not download pinned GitHub CLI $GH_VERSION assets."
    return 1
  fi
  expected=$(awk -v asset="$archive_name" '$2 == asset {print $1}' "$checksum_file")
  actual=$(sha256_for_file "$TEMP_DIR/$archive_name")
  if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then
    log_message "GitHub CLI checksum did not match checksums for $archive_name."
    return 1
  fi
  extract_dir="$TEMP_DIR/gh-extract"
  mkdir -p "$extract_dir" >> "$LOG_FILE" 2>&1 || return 1
  if [ "$OS_KIND" = macos ]; then
    if ! command -v unzip >/dev/null 2>&1 ||
       ! unzip -q "$TEMP_DIR/$archive_name" -d "$extract_dir" >> "$LOG_FILE" 2>&1; then
      log_message 'Could not extract the GitHub CLI zip archive.'
      return 1
    fi
  else
    if ! tar -xzf "$TEMP_DIR/$archive_name" -C "$extract_dir" >> "$LOG_FILE" 2>&1; then
      log_message 'Could not extract the GitHub CLI archive.'
      return 1
    fi
  fi
  candidate=$(find "$extract_dir" -type f -name gh -print | head -n 1)
  if [ -z "$candidate" ]; then
    log_message 'The pinned GitHub CLI archive did not contain a gh binary.'
    return 1
  fi
  if ! chmod 755 "$candidate" >> "$LOG_FILE" 2>&1; then
    return 1
  fi
  if [ -e "$BIN_DIR/gh" ] || [ -L "$BIN_DIR/gh" ]; then
    log_message "Could not install gh without replacing an existing $BIN_DIR/gh."
    return 1
  fi
  install_tmp="$BIN_DIR/.gh.tmp.$$"
  if ! cp "$candidate" "$install_tmp" >> "$LOG_FILE" 2>&1 ||
     ! chmod 755 "$install_tmp" >> "$LOG_FILE" 2>&1 ||
     ! mv "$install_tmp" "$BIN_DIR/gh" >> "$LOG_FILE" 2>&1; then
    rm -f "$install_tmp" >> "$LOG_FILE" 2>&1
    log_message "Could not install gh without replacing an existing $BIN_DIR/gh."
    return 1
  fi
  PATH="$BIN_DIR:$PATH"
  export PATH
  return 0
}

check_command() {
  command -v "$1" >/dev/null 2>&1
}

system_tools_step() {
  local missing_python=0
  local missing_text=
  local -a missing_packages
  missing_packages=()
  if ! ui_spin 'Check system tools' true; then
    return 1
  fi

  if [ "$OS_KIND" = macos ]; then
    if ! xcode-select -p >> "$LOG_FILE" 2>&1; then
      ui_warn 'Xcode Command Line Tools are required. The installer will open.'
      xcode-select --install >> "$LOG_FILE" 2>&1 || true
      if [ "$YES" -eq 1 ]; then
        ui_warn 'Finish the Command Line Tools installer, then run setup again.'
        STEP_WARNING=1
        return 0
      fi
      ui_input 'Finish installing the Command Line Tools, then press Enter' ''
      if ! xcode-select -p >> "$LOG_FILE" 2>&1; then
        log_message 'Xcode Command Line Tools were still unavailable after the installer prompt.'
        return 1
      fi
    fi
    if ! check_command python3; then
      log_message 'Python 3 is not installed; continuing without it.'
      STEP_WARNING=1
    fi
    return 0
  fi

  if check_command git && check_command curl && check_command tar && check_command unzip &&
     [ -f /etc/ssl/certs/ca-certificates.crt ] &&
     check_command make && check_command cc; then
    :
  else
    if ! check_command git; then missing_packages+=(git); missing_text="$missing_text git"; fi
    if ! check_command curl; then missing_packages+=(curl); missing_text="$missing_text curl"; fi
    if ! check_command tar; then missing_packages+=(tar); missing_text="$missing_text tar"; fi
    if ! check_command unzip; then missing_packages+=(unzip); missing_text="$missing_text unzip"; fi
    if ! check_command python3; then missing_packages+=(python3); missing_text="$missing_text python3"; missing_python=1; fi
    if ! check_command make || ! check_command cc; then
      missing_packages+=(build-essential)
      missing_text="$missing_text build-essential"
    fi
    if [ ! -f /etc/ssl/certs/ca-certificates.crt ]; then
      missing_packages+=(ca-certificates)
      missing_text="$missing_text ca-certificates"
    fi
  fi

  if [ "${#missing_packages[@]}" -gt 0 ]; then
    if check_command apt-get; then
      if [ "$YES" -eq 1 ] || ui_confirm "Install missing system tools with sudo apt-get?$missing_text" no; then
        if ! ui_spin 'Refresh apt package lists' sudo env DEBIAN_FRONTEND=noninteractive apt-get update -y; then
          return 1
        fi
        if ! ui_spin 'Install missing system tools' sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y "${missing_packages[@]}"; then
          return 1
        fi
      else
        log_message "System packages were not installed by request:$missing_text"
        STEP_WARNING=1
      fi
    else
      log_message "Non-apt Linux: install these system tools manually:$missing_text"
      ui_warn "Install missing tools manually:$missing_text"
      STEP_WARNING=1
    fi
  fi
  if [ "$missing_python" -eq 1 ] && ! check_command python3; then
    log_message 'Python 3 remains unavailable; continuing without it.'
    STEP_WARNING=1
  fi
  return 0
}

github_cli_step() {
  if ! ui_spin 'Check GitHub CLI version' true; then
    return 1
  fi
  if ! make_temp_dir; then
    return 1
  fi
  if [ -n "$(command -v gh 2>/dev/null)" ]; then
    local version
    version=$(get_gh_version)
    if version_at_least_gh_240 "$version"; then
      log_message "Using existing GitHub CLI $version."
      return 0
    fi
    ui_warn "GitHub CLI $version is older than 2.40; installing pinned $GH_VERSION."
  fi
  if ! ui_spin "Install GitHub CLI $GH_VERSION" install_gh_cli; then
    return 1
  fi
  local installed_version
  installed_version=$(get_gh_version)
  if ! version_at_least_gh_240 "$installed_version"; then
    log_message "Installed GitHub CLI version was not acceptable: $installed_version"
    return 1
  fi
  log_message "GitHub CLI $installed_version is ready."
}

gh_api_quiet() {
  if [ -n "$LOG_FILE" ]; then
    gh api "$@" 2>> "$LOG_FILE"
  else
    gh api "$@" 2>/dev/null
  fi
}

github_repository_access() {
  local push_permission
  if push_permission=$(gh_api_quiet "repos/$UNITE_REPOSITORY" -q '.permissions.push // false'); then
    if [ "$push_permission" = true ]; then
      printf 'push'
    else
      printf 'read-only'
    fi
  else
    printf 'none'
  fi
}

gh_authenticated() {
  gh auth status --active --hostname github.com >/dev/null 2>&1 ||
    gh auth status --hostname github.com >/dev/null 2>&1
}

github_sign_in_step() {
  local access
  if ui_spin 'Check GitHub authentication' gh_authenticated; then
    :
  elif [ -n "${GH_TOKEN-}" ]; then
    access=$(github_repository_access)
    if [ "$access" = none ]; then
      log_message 'gh auth status failed and the token could not read Unite-Medical/unite_2_0.'
      ui_warn 'GitHub repository access is not available; continuing so other setup can finish.'
    else
      log_message 'GitHub CLI status was unavailable, but the repository token is usable.'
      ui_warn 'GitHub CLI status is unavailable; repository access was verified.'
    fi
    STEP_WARNING=1
  elif [ "$YES" -eq 1 ] || [ ! -t 0 ]; then
    log_message 'GitHub authentication is required in noninteractive mode.'
    ui_fail 'Sign in with gh auth login, or set GH_TOKEN, then rerun with --yes.'
    return 1
  else
    if ! ui_spin 'Prepare GitHub web sign-in' true; then
      return 1
    fi
    ui_warn 'GitHub sign-in is needed. Follow the GitHub CLI web-auth prompts.'
    if ! gh auth login --hostname github.com --git-protocol https --web --scopes repo,read:org,workflow; then
      log_message 'GitHub CLI web authentication did not complete.'
      return 1
    fi
  fi

  if ! ui_spin 'Configure GitHub CLI for Git' gh auth setup-git; then
    return 1
  fi
  if GITHUB_LOGIN=$(gh_api_quiet user -q .login); then
    GITHUB_NAME=$(gh_api_quiet user -q '.name // empty' || true)
    GITHUB_EMAIL=$(gh_api_quiet user -q '.email // empty' || true)
  elif [ -n "${GH_TOKEN-}" ]; then
    GITHUB_LOGIN='GitHub token (no user profile)'
    GITHUB_NAME=
    GITHUB_EMAIL=
    log_message 'GitHub token is valid for repository access but has no user profile.'
  else
    log_message 'Could not read the GitHub account login.'
    return 1
  fi
  GITHUB_ACCESS=$(github_repository_access)
  if [ "$GITHUB_ACCESS" = none ]; then
    if [ "$GITHUB_LOGIN" != 'GitHub token (no user profile)' ]; then
      ui_warn "Ask Damon (GitHub: damon-alt) or Alex to invite $GITHUB_LOGIN to the Unite-Medical organization"
    else
      ui_warn 'The GitHub token could not read the Unite-Medical repository.'
    fi
    STEP_WARNING=1
  fi
  ui_ok "GitHub: $GITHUB_LOGIN ($GITHUB_ACCESS access)"
  return 0
}

git_identity_step() {
  local current_name
  local current_email
  local chosen_name
  local chosen_email
  if ! ui_spin 'Check current Git identity' true; then
    return 1
  fi
  current_name=$(git config --global --get user.name 2>/dev/null || true)
  current_email=$(git config --global --get user.email 2>/dev/null || true)
  if [ -n "$current_name" ] && [ -n "$current_email" ]; then
    log_message 'Global Git name and email are already set; leaving them unchanged.'
    return 0
  fi
  if [ "$YES" -eq 1 ]; then
    ui_warn 'Git identity is unset; set later with git config --global user.name/user.email.'
    STEP_WARNING=1
    return 0
  fi
  if [ -z "$current_name" ]; then
    chosen_name=${GITHUB_NAME-}
    if [ -z "$chosen_name" ] && [ "$GITHUB_LOGIN" != 'GitHub token (no user profile)' ]; then
      chosen_name=$GITHUB_LOGIN
    fi
    ui_input 'Git name' "$chosen_name"
    chosen_name=$UI_SELECTION
    if [ -z "$chosen_name" ]; then
      log_message 'Git user.name was not provided; continuing without changing it.'
      ui_warn 'Set later with git config --global user.name.'
      STEP_WARNING=1
    elif ! run_logged 'Set global Git user.name' git config --global user.name "$chosen_name"; then
      return 1
    fi
  fi
  if [ -z "$current_email" ]; then
    chosen_email=${GITHUB_EMAIL:-}
    if [ -z "$chosen_email" ] && [ -n "$GITHUB_LOGIN" ] &&
       [ "$GITHUB_LOGIN" != 'GitHub token (no user profile)' ]; then
      chosen_email="$GITHUB_LOGIN@users.noreply.github.com"
    fi
    ui_input 'Git email' "$chosen_email"
    chosen_email=$UI_SELECTION
    if [ -z "$chosen_email" ]; then
      log_message 'Git user.email was not provided; continuing without changing it.'
      ui_warn 'Set later with git config --global user.email.'
      STEP_WARNING=1
    elif ! run_logged 'Set global Git user.email' git config --global user.email "$chosen_email"; then
      return 1
    fi
  fi
  log_message 'Set only the missing global Git identity field(s) that were provided.'
}

source_nvm() {
  if [ -s "$UNITE_NVM_DIR/nvm.sh" ]; then
    . "$UNITE_NVM_DIR/nvm.sh"
    return 0
  fi
  return 1
}

nvm_dir_rc_fallback() {
  if [ "$UNITE_NVM_DIR" = "$HOME/.nvm" ]; then
    printf '%s' '$HOME/.nvm'
  else
    printf '%s' "$UNITE_NVM_DIR" |
      sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\$/\\$/g' -e 's/`/\\`/g'
  fi
}

ensure_shell_block() {
  local shell_name
  local shell_rc
  shell_name=$(basename "${SHELL:-bash}")
  case "$shell_name" in
    zsh)
      shell_rc="$HOME/.zshrc"
      ;;
    bash)
      if [ "$OS_KIND" = macos ]; then
        shell_rc="$HOME/.bash_profile"
      else
        shell_rc="$HOME/.bashrc"
      fi
      ;;
    *)
      if [ "$OS_KIND" = macos ]; then
        shell_rc="$HOME/.bash_profile"
      else
        shell_rc="$HOME/.bashrc"
      fi
      ;;
  esac
  if [ -f "$shell_rc" ] && grep -Fq '# >>> unite setup >>>' "$shell_rc"; then
    if grep -Fq '# <<< unite setup <<<' "$shell_rc"; then
      log_message "Unite shell setup block already exists in $shell_rc."
      return 0
    fi
    log_message "Found an incomplete Unite setup block in $shell_rc; leaving it untouched."
    return 2
  fi
  {
    printf '\n# >>> unite setup >>>\n'
    printf 'export PATH="$HOME/.unite/bin:$PATH"\n'
    printf 'export NVM_DIR="${NVM_DIR:-%s}"\n' "$(nvm_dir_rc_fallback)"
    printf '[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"\n'
    printf 'if command -v nvm >/dev/null 2>&1; then nvm use --silent default >/dev/null 2>&1; fi\n'
    printf '# <<< unite setup <<<\n'
  } >> "$shell_rc" 2>> "$LOG_FILE" || return 1
  log_message "Added the Unite setup block to $shell_rc."
}

node_step() {
  local node_version
  local node_major
  local installed_node_version
  local rc_result
  node_version=$NODE_MAJOR_DEFAULT
  if [ -n "$REPO_ROOT" ] && [ -f "$REPO_ROOT/.nvmrc" ]; then
    node_version=$(tr -d '[:space:]' < "$REPO_ROOT/.nvmrc")
  fi
  if [ -z "$node_version" ]; then
    node_version=$NODE_MAJOR_DEFAULT
  fi
  if [ -s "$UNITE_NVM_DIR/nvm.sh" ]; then
    if ! source_nvm; then
      return 1
    fi
    installed_node_version=$(nvm version "$node_version" 2>/dev/null || true)
    case "$installed_node_version" in
      v*)
        if ! run_logged 'Select Node.js version' nvm use "$node_version"; then
          return 1
        fi
        if ! run_logged 'Set nvm default Node.js version' nvm alias default "$node_version"; then
          return 1
        fi
        ;;
    esac
  fi
  if ! ui_spin 'Check current Node.js version' true; then
    return 1
  fi
  node_major=
  if check_command node; then
    node_major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)
  fi
  if [ "$node_major" != "$NODE_MAJOR_DEFAULT" ]; then
    if ! make_temp_dir; then
      return 1
    fi
    if [ ! -s "$UNITE_NVM_DIR/nvm.sh" ]; then
      if ! ui_spin "Download nvm v$NVM_VERSION" curl -fsSL "https://raw.githubusercontent.com/nvm-sh/nvm/v$NVM_VERSION/install.sh" -o "$TEMP_DIR/nvm-install.sh"; then
        return 1
      fi
      if ! ui_spin "Install nvm v$NVM_VERSION" env NVM_DIR="$UNITE_NVM_DIR" PROFILE=/dev/null bash "$TEMP_DIR/nvm-install.sh"; then
        return 1
      fi
    fi
    if ! ui_spin "Install Node.js $node_version" env NVM_DIR="$UNITE_NVM_DIR" bash -c '. "$NVM_DIR/nvm.sh" && nvm install "$1" && nvm alias default "$1"' unite-setup "$node_version"; then
      return 1
    fi
    if ! source_nvm; then
      log_message 'nvm was installed but its shell file is unavailable.'
      return 1
    fi
    if ! run_logged 'Select Node.js version' nvm use "$node_version"; then
      return 1
    fi
  fi
  node_major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)
  if [ "$node_major" != "$NODE_MAJOR_DEFAULT" ]; then
    log_message "Node.js major version $NODE_MAJOR_DEFAULT is required; found ${node_major:-none}."
    return 1
  fi
  rc_result=0
  ensure_shell_block || rc_result=$?
  if [ "$rc_result" -eq 2 ]; then
    STEP_WARNING=1
    ui_warn 'An incomplete shell setup block was left unchanged; see the setup log.'
  elif [ "$rc_result" -ne 0 ]; then
    return 1
  fi
  log_message "Node.js $(node --version) is ready."
}

normalize_origin() {
  local remote=$1
  remote=$(printf '%s' "$remote" | sed -E 's#^https://github.com/##; s#^git@github.com:##; s#^ssh://git@github.com/##; s#\.git$##' | tr '[:upper:]' '[:lower:]')
  printf '%s\n' "$remote"
}

repo_root_matches_unite() {
  local remote
  if [ -z "$REPO_ROOT" ] || { [ ! -d "$REPO_ROOT/.git" ] && [ ! -f "$REPO_ROOT/.git" ]; }; then
    return 1
  fi
  remote=$(git -C "$REPO_ROOT" remote get-url origin 2>/dev/null || true)
  [ "$(normalize_origin "$remote")" = 'unite-medical/unite_2_0' ]
}

repo_checkout_path() {
  local repo_name=$1
  if [ "$REPO_ROOT_REUSE" -eq 1 ] && [ "$repo_name" = unite_2_0 ]; then
    printf '%s\n' "$REPO_ROOT"
  else
    printf '%s\n' "$REPO_BASE_DIR/$repo_name"
  fi
}

main_repo_path() {
  local index=0
  while [ "$index" -lt "${#REPO_NAMES[@]}" ]; do
    if [ "${REPO_NAMES[$index]}" = unite_2_0 ]; then
      if [ -n "${REPO_PATHS[$index]-}" ]; then
        printf '%s\n' "${REPO_PATHS[$index]}"
      else
        repo_checkout_path unite_2_0
      fi
      return 0
    fi
    index=$((index + 1))
  done
  if [ "$REPO_ROOT_REUSE" -eq 1 ]; then
    printf '%s\n' "$REPO_ROOT"
  else
    printf '%s\n' "$REPO_BASE_DIR/unite_2_0"
  fi
}

valid_repo_name() {
  case "$1" in
    ''|.|..|*[!A-Za-z0-9._-]*)
      return 1
      ;;
    *)
      return 0
      ;;
  esac
}

parse_repo_csv() {
  local csv=$1
  local name
  local -a parsed
  REPO_NAMES=()
  IFS=, read -r -a parsed <<EOF
$csv
EOF
  for name in "${parsed[@]}"; do
    name=$(printf '%s' "$name" | tr -d '[:space:]')
    if ! valid_repo_name "$name"; then
      log_message "Invalid repository name supplied: $name"
      return 1
    fi
    REPO_NAMES+=("$name")
  done
}

repo_choice_label() {
  local repo_name=$1
  local description=$2
  local visibility=$3
  local description_length
  if [ -n "$description" ]; then
    description_length=$(printf '%s' "$description" | wc -m | tr -d '[:space:]')
    if [ "$description_length" -gt 50 ]; then
      description=$(printf '%s' "$description" | cut -c 1-49)
      description="${description}…"
    fi
    printf '%s — %s (%s)' "$repo_name" "$description" "$visibility"
  else
    printf '%s (%s)' "$repo_name" "$visibility"
  fi
}

repo_name_from_label() {
  local label=$1
  case "$label" in
    *' — '*)
      label=${label%% — *}
      ;;
    *' (public)')
      label=${label% (public)}
      ;;
    *' (private)')
      label=${label% (private)}
      ;;
    *' (unknown)')
      label=${label% (unknown)}
      ;;
  esac
  printf '%s\n' "$label"
}

repo_step() {
  local repo_list_file
  local repo_name
  local repo_path
  local remote
  local normalized
  local expected
  local branch
  local default_branch
  local tree_status
  local ahead_count
  local state
  local selected_names
  local setup_allowed
  local description
  local visibility
  local selected_default
  local choice_index
  local repo_root_default_base
  local -a choices
  REPO_ROOT_REUSE=0
  if [ -n "$DIR_OVERRIDE" ]; then
    REPO_BASE_DIR=$DIR_OVERRIDE
  elif [ -n "${UNITE_SETUP_DIR-}" ]; then
    REPO_BASE_DIR=$UNITE_SETUP_DIR
  else
    REPO_BASE_DIR="$HOME/Unite"
    if repo_root_matches_unite; then
      REPO_BASE_DIR=$(dirname "$REPO_ROOT")
      REPO_ROOT_REUSE=1
    fi
    if [ "$YES" -eq 0 ]; then
      repo_root_default_base=$REPO_BASE_DIR
      ui_input 'Where should repositories go?' "$REPO_BASE_DIR"
      REPO_BASE_DIR=$UI_SELECTION
      if [ "$REPO_BASE_DIR" != "$repo_root_default_base" ]; then
        REPO_ROOT_REUSE=0
      fi
    fi
  fi
  case "$REPO_BASE_DIR" in
    "~")
      REPO_BASE_DIR=$HOME
      ;;
    \~/*)
      REPO_BASE_DIR="$HOME/${REPO_BASE_DIR#\~/}"
      ;;
  esac
  case "$REPO_BASE_DIR" in
    /*)
      ;;
    *)
      REPO_BASE_DIR="$PWD/$REPO_BASE_DIR"
      ;;
  esac
  if ! mkdir -p "$REPO_BASE_DIR" >> "$LOG_FILE" 2>&1; then
    return 1
  fi

  if [ -n "$REPOS_OVERRIDE" ]; then
    if ! parse_repo_csv "$REPOS_OVERRIDE"; then
      ui_fail '--repos may contain simple repository names separated by commas.'
      return 1
    fi
  else
    if ! make_temp_dir; then
      return 1
    fi
    repo_list_file="$TEMP_DIR/repositories.txt"
    if ! ui_spin 'List Unite-Medical repositories' bash -c 'gh repo list Unite-Medical --json name,description,isPrivate --limit 100 --jq "$2" > "$1"' unite-setup "$repo_list_file" '.[] | [.name, (if (.description // "") == "" then "__UNITE_SETUP_EMPTY_DESCRIPTION__" else .description end), (if .isPrivate then "private" else "public" end)] | @tsv'; then
      return 1
    fi
    choices=()
    REPO_CHOICE_NAMES=()
    while IFS="$(printf '\t')" read -r repo_name description visibility; do
      if [ -n "$repo_name" ]; then
        if [ "$description" = '__UNITE_SETUP_EMPTY_DESCRIPTION__' ]; then
          description=
        fi
        choices+=("$(repo_choice_label "$repo_name" "$description" "$visibility")")
        REPO_CHOICE_NAMES+=("$repo_name")
      fi
    done < "$repo_list_file"
    if [ "${#choices[@]}" -eq 0 ]; then
      log_message 'No organization repositories were returned; defaulting to unite_2_0.'
      choices=('unite_2_0 (unknown)')
      REPO_CHOICE_NAMES=(unite_2_0)
      STEP_WARNING=1
    fi
    if [ "$YES" -eq 1 ]; then
      REPO_NAMES=(unite_2_0)
    else
      selected_default=
      choice_index=0
      while [ "$choice_index" -lt "${#REPO_CHOICE_NAMES[@]}" ]; do
        if [ "${REPO_CHOICE_NAMES[$choice_index]}" = unite_2_0 ]; then
          selected_default=${choices[$choice_index]}
          break
        fi
        choice_index=$((choice_index + 1))
      done
      if ! ui_choose_multi 'Choose repositories (x to toggle, Enter to confirm)' "$selected_default" "${choices[@]}"; then
        log_message 'Repository selection was cancelled.'
        return 1
      fi
      selected_names=$UI_SELECTION
      REPO_NAMES=()
      while IFS= read -r repo_name; do
        if [ -n "$repo_name" ]; then
          REPO_NAMES+=("$(repo_name_from_label "$repo_name")")
        fi
      done <<EOF
$selected_names
EOF
    fi
  fi

  if [ "${#REPO_NAMES[@]}" -eq 0 ]; then
    log_message 'No repositories were selected.'
    STEP_WARNING=1
    return 0
  fi
  REPO_PATHS=()
  REPO_BRANCHES=()
  REPO_STATES=()
  REPO_READY=()
  for repo_name in "${REPO_NAMES[@]}"; do
    if ! valid_repo_name "$repo_name"; then
      log_message "Invalid repository name supplied: $repo_name"
      return 1
    fi
    repo_path=$(repo_checkout_path "$repo_name")
    REPO_PATHS+=("$repo_path")
    setup_allowed=0
    state=
    branch=
    if [ -d "$repo_path" ]; then
      if [ ! -d "$repo_path/.git" ] && [ ! -f "$repo_path/.git" ]; then
        state='existing non-git folder; left untouched'
        STEP_WARNING=1
        ui_warn "$repo_name: $state"
      else
        remote=$(git -C "$repo_path" remote get-url origin 2>> "$LOG_FILE" || true)
        normalized=$(normalize_origin "$remote")
        expected=$(printf 'unite-medical/%s' "$repo_name" | tr '[:upper:]' '[:lower:]')
        if [ "$normalized" != "$expected" ]; then
          state='different origin; left untouched'
          STEP_WARNING=1
          ui_warn "$repo_name: $state"
        elif ! ui_spin "Fetch $repo_name" git -C "$repo_path" fetch origin; then
          return 1
        else
          branch=$(git -C "$repo_path" branch --show-current 2>> "$LOG_FILE" || true)
          tree_status=$(git -C "$repo_path" status --porcelain 2>> "$LOG_FILE" || true)
          default_branch=$(git -C "$repo_path" symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>> "$LOG_FILE" | sed 's#^origin/##')
          if [ -z "$default_branch" ]; then
            default_branch=$(gh api "repos/Unite-Medical/$repo_name" -q .default_branch 2>> "$LOG_FILE" || true)
          fi
          if [ -z "$tree_status" ] && [ -n "$default_branch" ] && [ "$branch" = "$default_branch" ]; then
            if ui_spin "Fast-forward $repo_name" git -C "$repo_path" pull --ff-only origin "$default_branch"; then
              state="on $branch; ff-only pull complete"
              setup_allowed=1
            else
              ahead_count=$(git -C "$repo_path" rev-list --count "origin/$default_branch..HEAD" 2>> "$LOG_FILE" || printf '0')
              if [ "${ahead_count:-0}" -gt 0 ] 2>/dev/null; then
                state="can't fast-forward (local commits); left untouched"
              else
                state="can't fast-forward; left untouched"
              fi
              STEP_WARNING=1
              ui_warn "$repo_name: $state"
            fi
          else
            if [ -n "$tree_status" ]; then
              state="local changes / on branch ${branch:-detached}: left untouched"
            else
              state="on branch ${branch:-detached}; not default; left untouched"
            fi
            STEP_WARNING=1
            ui_warn "$repo_name: $state"
          fi
        fi
      fi
    else
      if ! ui_spin "Clone $repo_name" gh repo clone "Unite-Medical/$repo_name" "$repo_path"; then
        return 1
      fi
      branch=$(git -C "$repo_path" branch --show-current 2>> "$LOG_FILE" || true)
      state="cloned on ${branch:-unknown}"
      setup_allowed=1
    fi
    REPO_BRANCHES+=("$branch")
    REPO_STATES+=("$state")
    REPO_READY+=("$setup_allowed")
    log_message "$repo_name: $state"
  done
}

dependencies_step() {
  local index
  local repo_name
  local repo_path
  local setup_allowed
  local -a args
  if ! ui_spin 'Check dependency manifests' true; then
    return 1
  fi
  index=0
  for repo_name in "${REPO_NAMES[@]}"; do
    repo_path=${REPO_PATHS[$index]-}
    setup_allowed=${REPO_READY[$index]-0}
    if [ "$setup_allowed" -ne 1 ]; then
      log_message "Skipping dependency changes for $repo_name because the checkout was left untouched."
      index=$((index + 1))
      continue
    fi
    if [ ! -f "$repo_path/package-lock.json" ]; then
      log_message "No package-lock.json in $repo_path; dependency install skipped."
    else
      if [ -d "$repo_path/node_modules" ]; then
        args=(bash -c 'cd "$1" && npm install --no-audit --no-fund' unite-setup "$repo_path")
      else
        args=(bash -c 'cd "$1" && npm ci' unite-setup "$repo_path")
      fi
      if ! ui_spin "Install dependencies for $repo_name" "${args[@]}"; then
        return 1
      fi
    fi
    if [ "$repo_name" = unite_2_0 ] && [ -f "$repo_path/scripts/prepare_private_build_inputs.mjs" ]; then
      if ! ui_spin 'Prepare empty local data stubs' bash -c 'cd "$1" && unset UNITE_PRIVATE_BUILD_INPUTS && node scripts/prepare_private_build_inputs.mjs' unite-setup "$repo_path"; then
        return 1
      fi
      log_message 'unite_2_0 local data preparation ran with private inputs disabled.'
    fi
    index=$((index + 1))
  done
}

parse_with_csv() {
  local item
  local -a parsed
  OPTIONAL_TOOLS=()
  [ -n "$WITH_OVERRIDE" ] || return 0
  IFS=, read -r -a parsed <<EOF
$WITH_OVERRIDE
EOF
  for item in "${parsed[@]}"; do
    item=$(printf '%s' "$item" | tr -d '[:space:]')
    case "$item" in
      vercel|codex)
        OPTIONAL_TOOLS+=("$item")
        ;;
      *)
        log_message "Unknown optional tool: $item"
        return 1
        ;;
    esac
  done
}

optional_tools_step() {
  local item
  local repo_path=
  local project_file
  local contents
  local -a choices
  choices=(vercel codex)
  if ! parse_with_csv; then
    ui_fail '--with accepts vercel and/or codex.'
    return 1
  fi
  if [ "$YES" -eq 1 ] && [ -z "$WITH_OVERRIDE" ]; then
    OPTIONAL_TOOLS=()
  elif [ -n "$WITH_OVERRIDE" ]; then
    :
  elif [ "$YES" -eq 0 ]; then
    if ! ui_choose_multi 'Optional tools (Tab to select; none selected)' '' "${choices[@]}"; then
      log_message 'Optional tools selection was cancelled; continuing without optional tools.'
      STEP_WARNING=1
      return 0
    fi
    OPTIONAL_TOOLS=()
    while IFS= read -r item; do
      case "$item" in
        vercel|codex) OPTIONAL_TOOLS+=("$item") ;;
      esac
    done <<EOF
$UI_SELECTION
EOF
  fi

  if [ "${#OPTIONAL_TOOLS[@]}" -eq 0 ]; then
    log_message 'Optional tools skipped.'
    ui_spin 'Skip optional tool installation' true || return 1
    return 0
  fi

  for item in "${OPTIONAL_TOOLS[@]}"; do
    if [ "$item" = vercel ]; then
      if ! ui_spin 'Prepare Vercel CLI sign-in' true; then
        return 1
      fi
      ui_warn 'Vercel sign-in uses an interactive CLI prompt.'
      if ! npx --yes vercel login; then
        STEP_WARNING=1
        ui_warn 'Vercel CLI sign-in did not complete; no project was linked.'
        continue
      fi
      for repo_path in "${REPO_PATHS[@]}"; do
        if [ -f "$repo_path/package.json" ] && [ -f "$repo_path/scripts/prepare_private_build_inputs.mjs" ]; then
          break
        fi
        repo_path=
      done
      if [ -n "$repo_path" ]; then
        project_file="$repo_path/.vercel/project.json"
        if [ -e "$project_file" ]; then
          STEP_WARNING=1
          ui_warn 'Existing Vercel project link left unchanged; no production project was linked.'
        else
          mkdir -p "$repo_path/.vercel" >> "$LOG_FILE" 2>&1 || return 1
          contents=$(printf '{"projectId":"%s","orgId":"%s"}\n' "$VERCEL_PROJECT_ID" "$VERCEL_ORG_ID")
          if ! (set -C; printf '%s' "$contents" > "$project_file") 2>> "$LOG_FILE"; then
            log_message 'Could not write the staging Vercel project link without replacing a file.'
            STEP_WARNING=1
          else
            ui_ok 'Linked the staging project only; no deploy or environment pull was run.'
          fi
        fi
      else
        STEP_WARNING=1
        ui_warn 'Select unite_2_0 to write the staging project link.'
      fi
      ui_warn 'Production deploys are handled only by Damon and Alex.'
    elif [ "$item" = codex ]; then
      if ! ui_spin 'Install Codex CLI' npm install -g @openai/codex; then
        STEP_WARNING=1
        ui_warn 'Codex CLI did not install.'
      else
        ui_ok 'Run codex when ready to sign in.'
      fi
    fi
  done
}

run_step() {
  local index=$1
  local title=$2
  local function_name=$3
  local result
  STEP_WARNING=0
  ui_step "$((index + 1))" "$title"
  "$function_name"
  result=$?
  if [ "$result" -eq 0 ]; then
    if [ "$STEP_WARNING" -eq 1 ]; then
      STEP_STATUS[$index]='!'
      ui_warn "$title completed with a warning."
    else
      STEP_STATUS[$index]='✓'
      ui_ok "$title complete."
    fi
    return 0
  fi
  FAILED_STEP_INDEX=$index
  STEP_STATUS[$index]='✗'
  ui_fail "$title failed."
  show_log_tail
  return "${result:-1}"
}

doctor_check() {
  local label=$1
  local result=$2
  if [ "$result" -eq 0 ]; then
    ui_ok "$label"
  else
    ui_warn "$label"
  fi
}

doctor_mode() {
  local node_major=
  local gh_version=
  local access=
  local doctor_warnings=0
  local tool
  local rc_file
  local shell_name
  local -a required
  PATH="$BIN_DIR:$PATH"
  export PATH
  if [ "$NO_GUI" -eq 0 ] && [ "$NO_COLOR_ENABLED" -eq 0 ] && [ -t 0 ] && [ -t 1 ]; then
    if [ -x "$BIN_DIR/gum" ]; then
      GUI_ENABLED=1
      PATH="$BIN_DIR:$PATH"
      export PATH
    elif command -v gum >/dev/null 2>&1; then
      GUI_ENABLED=1
    fi
  fi
  ui_header
  printf '\nDoctor mode checks only; no files or settings will be changed.\n\n'
  required=(git curl tar unzip)
  for tool in "${required[@]}"; do
    if check_command "$tool"; then
      ui_ok "$tool is installed."
    else
      ui_warn "$tool is missing."
      doctor_warnings=1
    fi
  done
  if check_command python3; then
    ui_ok 'python3 is installed.'
  else
    ui_warn 'python3 is missing (optional).'
  fi
  if [ "$OS_KIND" = macos ]; then
    if xcode-select -p >/dev/null 2>&1; then
      ui_ok 'Xcode Command Line Tools are available.'
    else
      ui_warn 'Xcode Command Line Tools are missing.'
      doctor_warnings=1
    fi
  elif [ "$OS_KIND" = linux ] && check_command apt-get; then
    if check_command make && check_command cc && [ -f /etc/ssl/certs/ca-certificates.crt ]; then
      ui_ok 'Build tools and CA certificates are available.'
    else
      ui_warn 'Build tools or CA certificates are missing.'
      doctor_warnings=1
    fi
  fi
  if check_command gh; then
    gh_version=$(get_gh_version)
    if version_at_least_gh_240 "$gh_version"; then
      ui_ok "GitHub CLI $gh_version is installed."
    else
      ui_warn "GitHub CLI is missing or older than 2.40 ($gh_version)."
      doctor_warnings=1
    fi
    if gh_authenticated; then
      GITHUB_LOGIN=$(gh_api_quiet user -q .login || true)
      if [ -z "$GITHUB_LOGIN" ] && [ -n "${GH_TOKEN-}" ]; then
        GITHUB_LOGIN='GitHub token (no user profile)'
      fi
      ui_ok "GitHub: ${GITHUB_LOGIN:-authenticated}."
      access=$(github_repository_access)
      ui_ok "GitHub access: $access."
    else
      ui_warn 'GitHub CLI is not authenticated.'
      doctor_warnings=1
    fi
  else
    ui_warn 'GitHub CLI is missing.'
    doctor_warnings=1
  fi
  if check_command node; then
    node_major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)
  fi
  if [ "$node_major" = "$NODE_MAJOR_DEFAULT" ]; then
    ui_ok "Node.js $(node --version) is ready."
  else
    ui_warn "Node.js $NODE_MAJOR_DEFAULT is required; found ${node_major:-none}."
    doctor_warnings=1
  fi
  if check_command npm; then
    ui_ok "npm $(npm --version) is installed."
  else
    ui_warn 'npm is missing.'
    doctor_warnings=1
  fi
  if [ -n "$(git config --global --get user.name 2>/dev/null || true)" ] &&
     [ -n "$(git config --global --get user.email 2>/dev/null || true)" ]; then
    ui_ok 'Global Git identity is set.'
  else
    ui_warn 'Global Git name and/or email is unset.'
  fi
  shell_name=$(basename "${SHELL:-bash}")
  case "$shell_name" in
    zsh) rc_file="$HOME/.zshrc" ;;
    bash)
      if [ "$OS_KIND" = macos ]; then rc_file="$HOME/.bash_profile"; else rc_file="$HOME/.bashrc"; fi
      ;;
    *)
      if [ "$OS_KIND" = macos ]; then rc_file="$HOME/.bash_profile"; else rc_file="$HOME/.bashrc"; fi
      ;;
  esac
  if [ -f "$rc_file" ] && grep -Fq '# >>> unite setup >>>' "$rc_file" &&
     grep -Fq '# <<< unite setup <<<' "$rc_file"; then
    ui_ok "Unite PATH/nvm block is in $rc_file."
  else
    ui_warn "Unite PATH/nvm block is not in $rc_file."
  fi
  if [ "$doctor_warnings" -eq 0 ]; then
    ui_ok 'Doctor checks passed.'
  else
    ui_warn 'Doctor found items that setup can address.'
  fi
  return 0
}

build_summary() {
  local i
  local mark
  local status
  local step_title
  local git_version
  local gh_version
  local node_version
  local npm_version
  local python_version
  local next_step
  local guide_path
  local main_repo
  local quoted_main_repo
  SUMMARY_TEXT='Setup summary'
  i=0
  while [ "$i" -lt 8 ]; do
    status=${STEP_STATUS[$i]-}
    case "$i" in
      0) step_title='System tools' ;;
      1) step_title='GitHub CLI' ;;
      2) step_title='GitHub sign-in' ;;
      3) step_title='Git identity' ;;
      4) step_title='Node.js 24' ;;
      5) step_title='Repositories' ;;
      6) step_title='Dependencies and local stubs' ;;
      7) step_title='Optional tools' ;;
    esac
    if [ -n "$status" ]; then
      mark=$(ui_status_mark "$status")
      SUMMARY_TEXT="$SUMMARY_TEXT
$mark $step_title"
    else
      mark=$(ui_status_mark '–')
      SUMMARY_TEXT="$SUMMARY_TEXT
$mark $step_title — skipped"
    fi
    i=$((i + 1))
  done
  git_version=$(git --version 2>/dev/null | sed 's/^git version //')
  gh_version=$(get_gh_version)
  node_version=$(node --version 2>/dev/null || printf 'not installed')
  npm_version=$(npm --version 2>/dev/null || printf 'not installed')
  python_version=$(python3 --version 2>/dev/null | awk '{print $2}')
  [ -n "$python_version" ] || python_version='not installed'
  SUMMARY_TEXT="$SUMMARY_TEXT

Tools: git ${git_version:-not installed} | gh ${gh_version:-not installed}
Node: $node_version | npm $npm_version | python3 $python_version
GitHub: ${GITHUB_LOGIN:-unknown} | access: $GITHUB_ACCESS"
  i=0
  while [ "$i" -lt "${#REPO_NAMES[@]}" ]; do
    SUMMARY_TEXT="$SUMMARY_TEXT
Repo: ${REPO_NAMES[$i]} | branch: ${REPO_BRANCHES[$i]-unknown}
State: ${REPO_STATES[$i]-not processed}
Path: ${REPO_PATHS[$i]-unknown}"
    i=$((i + 1))
  done
  main_repo=$(main_repo_path)
  if [ -n "$FAILED_STEP_INDEX" ]; then
    case "$FAILED_STEP_INDEX" in
      0) next_step='Install the missing system tools, then rerun this script.' ;;
      1) next_step='Check the network and GitHub CLI install log, then rerun this script.' ;;
      2) next_step='Run gh auth login (or set GH_TOKEN), then rerun this script.' ;;
      3) next_step='Set Git identity, then rerun this script.' ;;
      4) next_step='Install Node.js 24, then rerun this script.' ;;
      5) next_step='Resolve the repository access or checkout issue, then rerun this script.' ;;
      6) next_step='Review the dependency error in the setup log, then rerun this script.' ;;
      *) next_step='Review the optional-tool error in the setup log, then rerun this script.' ;;
    esac
  elif [ -d "$main_repo" ]; then
    quoted_main_repo=$(printf '%q' "$main_repo")
    next_step="cd $quoted_main_repo && npm run dev"
  else
    next_step='Select or clone unite_2_0 before starting the dev server.'
  fi
  if [ -d "$main_repo" ]; then
    guide_path="$main_repo/docs/DEVELOPER-SETUP.md"
  else
    guide_path='https://github.com/Unite-Medical/unite_2_0/blob/main/docs/DEVELOPER-SETUP.md'
  fi
  SUMMARY_TEXT="$SUMMARY_TEXT
Log: $LOG_FILE
Next: $next_step
Guide:
$guide_path

Fresh local data is empty stubs; no real inventory or orders.
See docs/PRIVATE_RUNTIME_CONFIGURATION.md for private data."
}

finish_setup() {
  build_summary
  printf '\n'
  ui_summary "$SUMMARY_TEXT"
  if [ "$YES" -eq 1 ]; then
    return 0
  fi
  if ui_confirm 'Run the test suite now? (~1 min)' no; then
    local main_repo
    main_repo=$(main_repo_path)
    if [ -d "$main_repo" ]; then
      if ui_spin 'Run npm test' bash -c 'cd "$1" && npm test' unite-setup "$main_repo"; then
        ui_ok 'Test suite passed.'
      else
        ui_fail 'Test suite failed.'
        show_log_tail
      fi
    else
      ui_warn 'unite_2_0 was not selected; there is no test suite to run.'
    fi
  fi
  if ui_confirm 'Start the dev server now?' no; then
    local main_repo
    local server_pid_file
    main_repo=$(main_repo_path)
    if [ ! -d "$main_repo" ]; then
      ui_warn 'unite_2_0 was not selected; no dev server was started.'
      return 0
    fi
    server_pid_file="$UNITE_HOME/dev-server-$(date '+%Y%m%d-%H%M%S').pid"
    if [ -e "$server_pid_file" ]; then
      ui_warn "Existing dev server marker left untouched: $server_pid_file"
      return 0
    fi
    (
      cd "$main_repo" || exit 1
      nohup npm run dev >> "$LOG_FILE" 2>&1 </dev/null &
      printf '%s\n' "$!" > "$server_pid_file"
    ) >> "$LOG_FILE" 2>&1
    ui_ok "Dev server started; see $LOG_FILE for output."
  fi
}

if [ -n "${BASH_SOURCE[0]-}" ] && [ "${BASH_SOURCE[0]}" != "$0" ]; then
  return 0
fi

if [ "$DOCTOR" -eq 1 ]; then
  trap 'on_stop' INT TERM
  doctor_mode
  exit $?
fi

if [ "$YES" -eq 0 ] && { [ ! -t 0 ] || [ ! -t 1 ]; }; then
  ui_fail 'No interactive terminal is available. Rerun with --yes or open a terminal.'
  exit 2
fi

if ! init_log; then
  ui_fail 'Could not create the setup log under ~/.unite/logs.'
  exit 1
fi
export LOG_FILE
trap 'on_stop' INT TERM
make_temp_dir || {
  ui_fail 'Could not create a temporary setup folder.'
  show_log_tail
  exit 1
}

if [ "$NO_GUI" -eq 0 ] && [ "$NO_COLOR_ENABLED" -eq 0 ] && [ -t 0 ] && [ -t 1 ]; then
  bootstrap_gum || true
fi
if [ "$GUI_ENABLED" -eq 0 ] && [ "$NO_GUI" -eq 0 ] &&
   [ "$NO_COLOR_ENABLED" -eq 0 ] && [ -t 0 ] && [ -t 1 ]; then
  ui_warn 'Gum is not available yet; using plain prompts until dependencies are ready.'
fi

ui_header
if ! ui_confirm 'Start setup' yes; then
  ui_warn 'Setup cancelled.'
  cleanup_temp_dir
  exit 0
fi

if ! run_step 0 'System tools' system_tools_step; then
  finish_setup
  cleanup_temp_dir
  exit 1
fi
if [ "$GUI_ENABLED" -eq 0 ] && [ "$NO_GUI" -eq 0 ] &&
   [ "$NO_COLOR_ENABLED" -eq 0 ] && [ -t 0 ] && [ -t 1 ]; then
  if bootstrap_gum; then
    ui_ok 'Unite terminal menus are ready.'
  fi
fi
if ! run_step 1 'GitHub CLI' github_cli_step; then
  finish_setup
  cleanup_temp_dir
  exit 1
fi
if ! run_step 2 'GitHub sign-in' github_sign_in_step; then
  finish_setup
  cleanup_temp_dir
  exit 1
fi
if ! run_step 3 'Git identity' git_identity_step; then
  finish_setup
  cleanup_temp_dir
  exit 1
fi
if ! run_step 4 'Node.js 24' node_step; then
  finish_setup
  cleanup_temp_dir
  exit 1
fi
if ! run_step 5 'Choose and clone repositories' repo_step; then
  finish_setup
  cleanup_temp_dir
  exit 1
fi
if ! run_step 6 'Install dependencies and local stubs' dependencies_step; then
  finish_setup
  cleanup_temp_dir
  exit 1
fi
if ! run_step 7 'Optional tools' optional_tools_step; then
  finish_setup
  cleanup_temp_dir
  exit 1
fi

finish_setup
cleanup_temp_dir
exit 0
