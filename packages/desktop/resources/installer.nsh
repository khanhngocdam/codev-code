# Picked up automatically by electron-builder: NsisTarget resolves
# `nsis.include` and falls back to <buildResources>/installer.nsh, and includes
# it *after* its own messages.yml/assistedMessages.yml language files. Later
# LangString definitions win, which is the only hook for changing a built-in
# installer string — addCustomMessageFileInclude reads those YAML files from
# app-builder-lib's own template directory and never from the project.
#
# Blanks the install-mode page's description line. On a first install it read
# "Fresh install for current user only." under radio buttons that already say
# "Only for me (<user>)" — the same fact twice, in a smaller font. The
# all-users line is left alone: "Fresh install for all users. (will prompt for
# admin credentials)" tells the user something the radio does not, namely that
# choosing it raises a UAC prompt.
#
# One definition per bundled language: multiLanguageInstaller is on by default,
# so app-builder-lib emits this string for all 26 languages in
# util/langs.ts#bundledLanguages, and an override for English alone would leave
# the other 25 showing it. Numeric LCIDs rather than ${LANG_*} constants, for
# the same reason electron-builder uses them — they do not require the language
# to have been inserted yet.
LangString freshInstallForCurrent 1033 ""
LangString freshInstallForCurrent 1031 ""
LangString freshInstallForCurrent 1036 ""
LangString freshInstallForCurrent 3082 ""
LangString freshInstallForCurrent 2052 ""
LangString freshInstallForCurrent 1028 ""
LangString freshInstallForCurrent 1041 ""
LangString freshInstallForCurrent 1042 ""
LangString freshInstallForCurrent 1040 ""
LangString freshInstallForCurrent 1043 ""
LangString freshInstallForCurrent 1030 ""
LangString freshInstallForCurrent 1053 ""
LangString freshInstallForCurrent 1044 ""
LangString freshInstallForCurrent 1035 ""
LangString freshInstallForCurrent 1049 ""
LangString freshInstallForCurrent 2070 ""
LangString freshInstallForCurrent 1046 ""
LangString freshInstallForCurrent 1045 ""
LangString freshInstallForCurrent 1058 ""
LangString freshInstallForCurrent 1029 ""
LangString freshInstallForCurrent 1051 ""
LangString freshInstallForCurrent 1038 ""
LangString freshInstallForCurrent 1025 ""
LangString freshInstallForCurrent 1055 ""
LangString freshInstallForCurrent 1054 ""
LangString freshInstallForCurrent 1066 ""
