/*
 * 文房 Wenfang — 試算表（Excel）觸控編輯器的編輯功能。取代 spreadsheeteditor/mobile/src/lib/patch.jsx。
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { runInAction } from 'mobx';
import { clipboard, getEditAdd, getUndoRedo, icon, initThemeColors, last, layout, on, openPanel } from './wenfang';

const EditorUIController = () => null;

EditorUIController.isSupportEditFeature = () => true;
EditorUIController.initThemeColors = initThemeColors;

EditorUIController.toolbarOptions = {
    getUndoRedo,
    // 工作表有保護時，沒開放的那一種就不能編輯
    getEditOptions: ({ disabledEdit, disabledAdd, wsProps, focusOn, isShapeLocked, onEditClick, onAddClick }) => getEditAdd({
        disabledEdit: disabledEdit || (focusOn === 'obj' ? wsProps?.Objects && isShapeLocked : wsProps?.FormatCells),
        disabledAdd: disabledAdd || (wsProps?.Objects && wsProps?.InsertHyperlinks && wsProps?.Sort),
        onEditClick,
        onAddClick
    })
};

EditorUIController.initFonts = ({ storeCellSettings, storeTextSettings }) => {
    on('asc_onInitEditorFonts', (fonts, select) => {
        storeCellSettings.initEditorFonts(fonts, select);
        storeTextSettings.initEditorFonts(fonts, select);
    });
    // 正在儲存格裡打字時，換到不同格式的字。這時只有字型的資訊，沒有對齊方式。
    on('asc_onEditorSelectionChanged', font => runInAction(() => {
        const name = font.asc_getFontName(), size = font.asc_getFontSize(), color = font.asc_getFontColor();
        const look = {
            isBold: font.asc_getFontBold(), isItalic: font.asc_getFontItalic(),
            isUnderline: font.asc_getFontUnderline(), isStrikethrough: font.asc_getFontStrikeout()
        };
        Object.assign(storeCellSettings, look, { fontInfo: { name, size, color }, fontColor: storeCellSettings.resetColor(color) });
        Object.assign(storeTextSettings, look, {
            fontName: name, fontSize: size, textColor: storeTextSettings.resetTextColor(color),
            isSuperscript: font.asc_getFontSuperscript(), isSubscript: font.asc_getFontSubscript()
        });
    }));
};

EditorUIController.initEditorStyles = store => on('asc_onInitEditorStyles', styles => {
    store.initCellStyles(styles.map(style => ({ name: style.asc_getName(), image: style.asc_getImage() })));
});

const isObject = selection => {
    const type = Asc.c_oAscSelectionType;
    return [type.RangeImage, type.RangeShape, type.RangeShapeText, type.RangeChart, type.RangeChartText].includes(selection);
};

let focus; // 選取狀態（storeFocusObjects），選單要看是不是正在打字

EditorUIController.initCellInfo = ({ storeFocusObjects: store, storeCellSettings, storeTextSettings }) => {
    focus = store;
    const find = test => last(store._focusObjects, test);
    const isImage = (type, value) => type === Asc.c_oAscTypeSelectElement.Image && value;
    const isChart = (type, value) => isImage(type, value) && value.get_ChartProperties();
    const isShape = (type, value) => isImage(type, value) && value.get_ShapeProperties();

    store.intf = {
        getChartObject: () => find(isChart),
        getShapeObject: () => find(isShape),
        getImageObject: () => find((type, value) => isImage(type, value) && !isChart(type, value) && !isShape(type, value)),
        getParagraphObject: () => find(type => type === Asc.c_oAscTypeSelectElement.Paragraph),
        getTableObject: () => store.focusOn === 'cell' ? store._cellInfo?.asc_getFormatTableInfo() : null,
        getSelections: () => {
            const info = store._cellInfo;
            if (!info || isObject(info.asc_getSelectionType())) return store.objects;
            return ['cell', info.asc_getFormatTableInfo() && 'table', info.asc_getHyperlink() && 'hyperlink'].filter(Boolean);
        }
    };

    on('asc_onSelectionChanged', info => {
        const object = isObject(info.asc_getSelectionType());
        store.resetCellInfo(info);
        store.resetFocusObjects(object ? Common.EditorApi.get().asc_getGraphicObjectProps() : []);
        store.changeFocus(object);
        store.setIsLocked(info);
        storeCellSettings.initCellSettings(info);
        storeTextSettings.initTextSettings(info);
    });

    keyboardOnDoubleTap();
};

/**
 * 點兩下儲存格要能馬上打字。手機只准許在手指剛離開螢幕的當下叫出鍵盤，
 * 引擎卻要等到取得儲存格之後才開始編輯，所以自己看點了幾下，先把鍵盤叫出來。
 *
 * 點兩下的時候，瀏覽器送出的事件不一樣：iPhone 有時只送一次 touchend，接著送 dblclick；
 * 有的瀏覽器送兩次 touchend，沒有 dblclick，引擎就不會開始編輯。兩種都要處理。
 */
const keyboardOnDoubleTap = () => {
    const near = '#editor_sdk';
    let before = { time: 0 };
    let keep = 0;
    let native = false; // 瀏覽器自己有沒有送出 dblclick

    const keyboard = time => {
        const input = document.getElementById('area_id');
        if (!input) return;
        keep = time + 1200;
        input.focus({ preventScroll: true });
        setTimeout(() => { // 點到不能打字的地方，就把鍵盤收回去
            if (!focus.isEditCell && focus.focusOn === 'cell' && document.activeElement === input) input.blur();
        }, 1200);
    };
    document.addEventListener('dblclick', event => {
        if (!event.isTrusted || !event.target.closest?.(near)) return;
        native = true;
        keyboard(event.timeStamp);
    }, true);
    document.addEventListener('touchend', event => {
        const { target, timeStamp: time } = event;
        const { clientX, clientY } = event.changedTouches[0];
        if (event.touches.length || !target.closest?.(near)) return;
        const twice = time - before.time < 400 && Math.hypot(clientX - before.x, clientY - before.y) < 24;
        before = { time: twice ? 0 : time, x: clientX, y: clientY };
        if (!twice) return;
        native = false;
        keyboard(time);
        setTimeout(() => {
            if (!native) target.dispatchEvent(new MouseEvent('dblclick', { clientX, clientY, view: window, detail: 2, bubbles: true, cancelable: true }));
        }, 350);
    }, true);
    // Safari 接著會補上滑鼠的動作，當成點在別處，鍵盤馬上又收回去
    document.addEventListener('mousedown', event => event.timeStamp < keep && event.preventDefault(), true);
};

EditorUIController.ContextMenu = {
    mapMenuItems: controller => {
        const { t, isDisconnected, isVersionHistoryMode, canCopy, canViewComments, canComments, wsProps, isResolvedComments } = controller.props;
        const caption = (name, event) => ({ caption: t(`ContextMenu.${name}`), event });
        const api = Common.EditorApi.get();
        const info = api.asc_getCellInfo();
        const type = Asc.c_oAscSelectionType;
        const selection = info.asc_getSelectionType();
        const object = isObject(selection);
        const typing = focus.isEditCell;
        const columns = selection === type.RangeCol;
        const rows = selection === type.RangeRow;
        const cells = selection === type.RangeCells;

        const locked = info.asc_getLocked() || info.asc_getLockedTable?.() || info.asc_getLockedPivotTable?.();
        const editable = !isDisconnected && !isVersionHistoryMode && !locked && !(object && wsProps?.Objects);

        const icons = [
            editable && canCopy !== false && icon('cut'),
            canCopy !== false && icon('copy'),
            editable && icon('paste')
        ].filter(Boolean);
        if (typing) return layout(controller, icons, [caption('menuSelectAll', 'selectall')]);

        const many = Boolean(api.asc_getActiveRangeStr(Asc.referenceType.A, null, null, true)); // 不只一格
        const format = editable && !object && !wsProps?.FormatCells;
        const merged = info.asc_getMerge();
        const wrapped = info.asc_getXfs().asc_getWrapText();
        const frozen = api.asc_getSheetViewSettings().asc_getIsFreezePane();
        const link = cells && info.asc_getHyperlink();
        const comments = info.asc_getComments() ?? [];
        const comment = comments.length > 0 && (isResolvedComments || !comments[0].asc_getSolved());

        return layout(controller, icons, [
            comment && canViewComments && caption('menuViewComment', 'viewcomment'),
            api.asc_canFillHandle() && caption('menuAutofill', 'autofillCells'),
            editable && caption(object ? 'menuEdit' : 'menuCell', 'edit'),
            editable && caption('menuDelete', 'delete'),
            editable && rows && !wsProps?.InsertRows && caption('menuAddRow', 'addrow'),
            editable && rows && !wsProps?.DeleteRows && caption('menuDeleteRow', 'deleterow'),
            editable && columns && !wsProps?.InsertColumns && caption('menuAddColumn', 'addcolumn'),
            editable && columns && !wsProps?.DeleteColumns && caption('menuDeleteColumn', 'deletecolumn'),
            editable && (rows && !wsProps?.FormatRows || columns && !wsProps?.FormatColumns) && caption('menuHide', 'hide'),
            editable && (rows && !wsProps?.FormatRows || columns && !wsProps?.FormatColumns) && caption('menuShow', 'show'),
            format && many && merged === Asc.c_oAscMergeOptions.None && caption('menuMerge', 'merge'),
            format && many && merged > Asc.c_oAscMergeOptions.None && caption('menuUnmerge', 'unmerge'),
            format && cells && caption(wrapped ? 'menuUnwrap' : 'menuWrap', wrapped ? 'unwrap' : 'wrap'),
            editable && link && !wsProps?.InsertHyperlinks && caption('menuEditLink', 'editlink'),
            editable && cells && !link && !wsProps?.InsertHyperlinks && caption('menuAddLink', 'addlink'),
            editable && cells && canComments && comments.length === 0 && !wsProps?.Objects && caption('menuAddComment', 'addcomment'),
            !object && caption(frozen ? 'menuUnfreezePanes' : 'menuFreezePanes', 'freeze'),
            !object && caption('menuSelectAll', 'selectall')
        ]);
    },

    handleMenuItemClick: (controller, action) => {
        const api = Common.EditorApi.get();
        const columns = () => api.asc_getCellInfo().asc_getSelectionType() === Asc.c_oAscSelectionType.RangeCol;
        switch (action) {
            case 'cut': clipboard(controller, action, () => api.asc_Cut()); break;
            case 'copy': clipboard(controller, action, () => api.asc_Copy()); break;
            case 'paste': clipboard(controller, action, () => api.asc_Paste()); break;
            case 'edit': openPanel(controller, 'edit'); break;
            case 'delete': api.asc_emptyCells(Asc.c_oAscCleanOptions.Text); break; // 清掉內容，格式留著；選到圖片或圖表就刪掉它
            case 'addrow': api.asc_insertCells(Asc.c_oAscInsertOptions.InsertRows); break;
            case 'deleterow': api.asc_deleteCells(Asc.c_oAscDeleteOptions.DeleteRows); break;
            case 'addcolumn': api.asc_insertCells(Asc.c_oAscInsertOptions.InsertColumns); break;
            case 'deletecolumn': api.asc_deleteCells(Asc.c_oAscDeleteOptions.DeleteColumns); break;
            case 'hide': columns() ? api.asc_hideColumns() : api.asc_hideRows(); break;
            case 'show': columns() ? api.asc_showColumns() : api.asc_showRows(); break;
            case 'merge': controller.onMergeCells(); break;
            case 'unmerge': api.asc_mergeCells(Asc.c_oAscMergeOptions.None); break;
            case 'wrap': api.asc_setCellTextWrap(true); break;
            case 'unwrap': api.asc_setCellTextWrap(false); break;
            case 'addlink': openPanel(controller, 'add-link'); break;
            case 'editlink': openPanel(controller, 'edit-link'); break;
            case 'addcomment': Common.Notifications.trigger('addcomment'); break;
            case 'freeze': api.asc_freezePane(); break;
            case 'selectall': api.asc_EditSelectAll(); break;
            default: return false; // 其餘由原本的程式處理
        }
        return true;
    }
};

export default EditorUIController;
