/*
 * 文房 Wenfang — 觸控編輯器的編輯功能，三個編輯器共用的部分。
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * ONLYOFFICE 的手機介面是開放原始碼，但把「可以編輯」的接線抽掉了，只留空的 lib/patch.jsx。
 * 這個資料夾把那些接線重新寫出來（2026-12-29）。面板和動作本身都是原本就有的程式。
 */
import React from 'react';
import { f7, Link } from 'framework7-react';
import { Device } from '../../../../common/mobile/utils/device';
import SvgIcon from '@common/lib/component/SvgIcon';
import IconUndoIos from '@common-ios-icons/icon-undo.svg?ios';
import IconUndoAndroid from '@common-android-icons/icon-undo.svg';
import IconRedoIos from '@common-ios-icons/icon-redo.svg?ios';
import IconRedoAndroid from '@common-android-icons/icon-redo.svg';
import IconEditIos from '@common-ios-icons/icon-edit-settings.svg?ios';
import IconEditAndroid from '@common-android-icons/icon-edit-settings.svg';
import IconAddIos from '@common-ios-icons/icon-plus.svg?ios';
import IconAddAndroid from '@common-android-icons/icon-plus.svg';
import IconCut from '@common-icons/icon-cut.svg';
import IconCopy from '@common-icons/icon-copy.svg';
import IconPaste from '@common-icons/icon-paste.svg';

const Button = ({ ios, android, disabled, ...props }) => (
    <Link iconOnly href={false} className={disabled ? 'disabled' : ''} {...props}>
        <SvgIcon slot="media" symbolId={(Device.ios ? ios : android).id} className="icon icon-svg" />
    </Link>
);

export const getUndoRedo = ({ disabledUndo, disabledRedo, onUndoClick, onRedoClick }) => [
    <Button key="undo-link" ios={IconUndoIos} android={IconUndoAndroid} disabled={disabledUndo} onClick={onUndoClick} />,
    <Button key="redo-link" ios={IconRedoIos} android={IconRedoAndroid} disabled={disabledRedo} onClick={onRedoClick} />
];

export const getEditAdd = ({ disabledEdit, disabledAdd, onEditClick, onAddClick }) => [
    <Button key="edit-link" id="btn-edit" ios={IconEditIos} android={IconEditAndroid} disabled={disabledEdit} onClick={onEditClick} />,
    <Button key="add-link" id="btn-add" ios={IconAddIos} android={IconAddAndroid} disabled={disabledAdd} onClick={onAddClick} />
];

export const on = (event, handler) => Common.EditorApi.get().asc_registerCallback(event, handler);

export const initThemeColors = () => {
    on('asc_onSendThemeColors', (colors, standart) => Common.Utils.ThemeColor.setColors(colors, standart));
    Object.assign(f7.params.dialog, { buttonOk: '確定', buttonCancel: '取消' }); // 沒有另外指定文字的對話框
};

/** 選到的東西：由外到內排好，取最裡面那一個。 */
export const last = (objects, test) => {
    for (let i = (objects?.length ?? 0) - 1; i >= 0; i--) {
        const value = objects[i].get_ObjectValue();
        if (test(objects[i].get_ObjectType(), value)) return value;
    }
};

/** 文字的字型、大小、粗斜體。文件和簡報一樣。 */
export const initFonts = store => {
    on('asc_onInitEditorFonts', (fonts, select) => store.initEditorFonts(fonts, select));
    on('asc_onFontFamily', font => store.resetFontName(font));
    on('asc_onFontSize', size => store.resetFontSize(size));
    on('asc_onBold', value => store.resetIsBold(value));
    on('asc_onItalic', value => store.resetIsItalic(value));
    on('asc_onUnderline', value => store.resetIsUnderline(value));
    on('asc_onStrikeout', value => store.resetIsStrikeout(value));
};

export const initTableTemplates = store => on('asc_onInitTableTemplates', () => store.initTableTemplates());

export const updateChartStyles = (store, focus) => on('asc_onUpdateChartStyles', () => {
    const type = focus.chartObject?.get_ChartProperties()?.getType();
    if (type != null) store.updateChartStyles(Common.EditorApi.get().asc_getChartPreviews(type));
});

// ------------------------------------------------------------------ 長按選單

// 開始打字，選單就收起來，不要擋住正在打的字
document.addEventListener('keydown', () => {
    if (document.querySelector('#idx-context-menu-popover.modal-in')) f7.popover.close('#idx-context-menu-popover');
}, true);

const ICONS = { cut: IconCut.id, copy: IconCopy.id, paste: IconPaste.id };

export const icon = event => ({ event, icon: ICONS[event] });

/**
 * 排出選單。手機放不下的收進「更多」。
 * @param {object} controller
 * @param {{event: string, icon: string}[]} icons
 * @param {({event: string, caption: string}|false|null|undefined)[]} texts  照重要程度排
 */
export const layout = (controller, icons, texts) => {
    const items = texts.filter(Boolean);
    const room = !Device.phone ? 7 : window.innerWidth < 400 ? 2 : 3;
    controller.extraItems = items.length > room + 1 ? items.splice(room) : [];
    if (controller.extraItems.length) {
        items.push({ caption: controller.props.t('ContextMenu.menuMore'), event: 'showActionSheet' });
    }
    return [...icons, ...items];
};

/** 面板要等選單收好才開，不然會被一起關掉。 */
export const openPanel = (controller, ...panel) => {
    const wait = document.querySelector('.actions-modal.modal-in') ? 400 : 0;
    setTimeout(() => controller.props.openOptions(...panel), wait);
};

/** 剪下、複製、貼上。做不到時才說明只能在這個檔案裡用。 */
export const clipboard = (controller, action, run) => {
    if (action === 'paste' && !Device.ios && navigator.clipboard?.read) {
        window.TestUseNewPaste = true; // 用瀏覽器的剪貼簿，才貼得進別的 app 複製的東西；iOS 走系統的「貼上」
    }
    const done = run();
    if (action !== 'paste' && !done) controller.showCopyCutPasteModal();
};

export const closeEdit = () => {
    if (Device.phone) f7.sheet.close('#edit-sheet', true);
    else f7.popover.close('#edit-popover');
};
