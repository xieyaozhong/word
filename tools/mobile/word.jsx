/*
 * 文房 Wenfang — 文件（Word）觸控編輯器的編輯功能。取代 documenteditor/mobile/src/lib/patch.jsx。
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';
import { f7 } from 'framework7-react';
import { AddCommentController, EditCommentController } from '../../../../common/mobile/lib/controller/collaboration/Comments';
import { clipboard, getEditAdd, getUndoRedo, icon, initFonts, initTableTemplates, initThemeColors, last, layout, on, openPanel, updateChartStyles } from './wenfang';

const EditorUIController = () => null;

EditorUIController.isSupportEditFeature = () => true;
EditorUIController.getUndoRedo = getUndoRedo;
EditorUIController.getToolbarOptions = getEditAdd;
EditorUIController.initThemeColors = initThemeColors;
EditorUIController.initFonts = initFonts;
EditorUIController.initTableTemplates = initTableTemplates;
EditorUIController.updateChartStyles = updateChartStyles;

EditorUIController.initEditorStyles = store => {
    on('asc_onInitEditorStyles', styles => store.initEditorStyles(styles));
    on('asc_onParaStyleName', name => store.changeParaStyleName(name));
};

const isImage = (type, value) => type === Asc.c_oAscTypeSelectElement.Image && value;
const isChart = (type, value) => isImage(type, value) && value.get_ChartProperties();
const isShape = (type, value) => isImage(type, value) && value.get_ShapeProperties();

EditorUIController.initFocusObjects = store => {
    const find = test => last(store._focusObjects, test);
    const is = name => type => type === Asc.c_oAscTypeSelectElement[name];

    store.intf = {
        getHeaderObject: () => find(is('Header')),
        getParagraphObject: () => find(is('Paragraph')),
        getTableObject: () => find(is('Table')),
        getLinkObject: () => find(is('Hyperlink')),
        getChartObject: () => find(isChart),
        getShapeObject: () => find(isShape),
        getImageObject: () => find((type, value) => isImage(type, value) && !isChart(type, value) && !isShape(type, value)),

        filterFocusObjects: () => {
            const found = new Set();
            for (const object of store._focusObjects) {
                const type = object.get_ObjectType();
                const value = object.get_ObjectValue();
                if (is('Paragraph')(type)) found.add('text').add('paragraph');
                else if (is('Table')(type)) found.add('table');
                else if (is('Header')(type)) found.add('header');
                else if (is('Hyperlink')(type)) found.add('hyperlink');
                else if (isChart(type, value)) found.add('chart');
                else if (isShape(type, value)) found.add('shape');
                else if (isImage(type, value)) found.add('image');
            }
            if (found.has('chart')) found.delete('shape');
            return [...found];
        }
    };

    on('asc_onFocusObject', objects => store.resetFocusObjects(objects));
};

EditorUIController.getEditCommentControllers = () => [
    <AddCommentController key="add-comment" />,
    <EditCommentController key="edit-comment" />
];

/** 游標所在段落的編號（項目符號不算）。 */
const numbering = api => {
    const id = api.asc_GetCurrentNumberingId();
    if (id === null) return null;
    const level = api.asc_GetNumberingPr(id).get_Lvl(api.asc_GetCurrentNumberingLvl());
    const format = level.get_Format();
    return format === Asc.c_oAscNumberingFormat.None || format === Asc.c_oAscNumberingFormat.Bullet ? null : { start: api.asc_GetCalculatedNumberingValue() ?? 1 };
};

const setNumber = controller => {
    const api = Common.EditorApi.get();
    const t = name => controller.props.t(`ContextMenu.${name}`);
    f7.dialog.create({
        title: t('textNumberingValue'),
        content: `<div class="dialog-input-field input"><input type="number" inputmode="numeric" min="0" max="16383" value="${numbering(api)?.start ?? 1}"></div>`,
        buttons: [{ text: t('menuCancel') }, { text: t('textOk'), bold: true }],
        onClick: (dialog, index) => {
            const value = parseInt(dialog.$el.find('input').val(), 10);
            if (index === 1 && value >= 0 && value <= 16383) api.asc_RestartNumbering(value);
        }
    }).open();
};

EditorUIController.ContextMenu = {
    mapMenuItems: controller => {
        const { t, isDisconnected, isViewer, canCopy, canViewComments, canComments, canEditComments, isProtected, typeProtection, canReview, displayMode } = controller.props;
        const caption = (name, event) => ({ caption: t(`ContextMenu.${name}`), event });
        const api = Common.EditorApi.get();
        const stack = api.getSelectedElements();
        const type = Asc.c_oAscTypeSelectElement;
        const find = test => last(stack, test);

        const text = find(kind => kind === type.Paragraph);
        const image = find(isImage);
        const table = find(kind => kind === type.Table);
        const link = find(kind => kind === type.Hyperlink);
        const header = find(kind => kind === type.Header);
        const locked = [text, image, table, header].some(value => value?.get_Locked?.());

        const selected = api.can_CopyCut();
        const open = !isProtected || typeProtection === Asc.c_oAscEDocProtect.TrackedChanges;
        const editable = !isDisconnected && !isViewer && !locked && open && ![Asc.c_oAscDisplayModeInReview.Final, Asc.c_oAscDisplayModeInReview.Original].includes(displayMode);
        const commenting = open || typeProtection === Asc.c_oAscEDocProtect.Comments;

        const icons = [
            editable && selected && canCopy && icon('cut'),
            selected && canCopy && icon('copy'),
            editable && icon('paste')
        ].filter(Boolean);

        const list = editable && text && !image ? numbering(api) : null;

        return layout(controller, icons, [
            controller.isComments && canViewComments && caption('menuViewComment', 'viewcomment'),
            link && caption('menuOpenLink', 'openlink'),
            editable && caption('menuEdit', 'edit'),
            editable && (selected || image) && caption('menuDelete', 'delete'),
            editable && link && caption('menuEditLink', 'editlink'),
            editable && !link && text && !image && api.can_AddHyperlink() !== false && caption('menuAddLink', 'addlink'),
            !isDisconnected && !locked && canComments && (!isViewer || canEditComments) && commenting && !header && !(image && !text) && api.can_AddQuotedComment() !== false && caption('menuAddComment', 'addcomment'),
            editable && table && api.CheckBeforeMergeCells() && caption('menuMerge', 'merge'),
            editable && table && api.CheckBeforeSplitCells() && caption('menuSplit', 'split'),
            editable && table && caption('menuDeleteTable', 'deletetable'),
            list && caption('menuStartNewList', 'newlist'),
            list && caption('menuContinueNumbering', 'continuelist'),
            list && caption('menuStartNumberingFrom', 'setnumber'),
            editable && canReview && controller.inRevisionChange && caption('menuReviewChange', 'reviewchange'),
            editable && api.asc_GetTableOfContentsPr(true) && caption('textRefreshEntireTable', 'refreshEntireTable'),
            editable && api.asc_GetTableOfContentsPr(true) && caption('textRefreshPageNumbersOnly', 'refreshPageNumbers')
        ]);
    },

    handleMenuItemClick: (controller, action) => {
        const api = Common.EditorApi.get();
        switch (action) {
            case 'cut': clipboard(controller, action, () => api.Cut()); break;
            case 'copy': clipboard(controller, action, () => api.Copy()); break;
            case 'paste': clipboard(controller, action, () => api.Paste()); break;
            case 'edit': openPanel(controller, 'edit'); break;
            case 'delete': api.asc_Remove(); break;
            case 'addlink': openPanel(controller, 'add-link'); break;
            case 'editlink': openPanel(controller, 'edit-link'); break;
            case 'addcomment': Common.Notifications.trigger('addcomment'); break;
            case 'merge': api.MergeCells(); break;
            case 'split': controller.showSplitModal(); break;
            case 'deletetable': api.remTable(); break;
            case 'newlist': api.asc_RestartNumbering(1); break;
            case 'continuelist': api.asc_ContinueNumbering(); break;
            case 'setnumber': setNumber(controller); break;
            default: return false; // 其餘由原本的程式處理
        }
        return true;
    }
};

export default EditorUIController;
